import {
	ActionExecutionResult,
	ActionExecutionResultCode,
	ActivatePayload,
	DeviceStatusDetail,
	DeviceStatusInput,
	ExpectedPlayoutItem,
	Mappings,
	MediaObject,
	SomeMappingVizMSE,
	StatusCode,
	TSRTimelineContent,
	VizMSEActionMethods,
	VizMSEActions,
	VizMSEDeviceTypes,
	VizMSEOptions,
	VizMSEStatusCode,
	VizResetPayload,
} from 'timeline-state-resolver-types'
import type { Device, DeviceContextAPI, DeviceTimelineState } from 'timeline-state-resolver-api'
import { createMSE, MSE } from '@tv2media/v-connection'
import { HTTPClientError, HTTPServerError } from '@tv2media/v-connection/dist/msehttp'
import { t } from '../../lib.js'
import { convertStateToVizMSE } from './convertState.js'
import { diffVizMSEStates } from './diffState.js'
import { VizMSEElementPreparer } from './elementPreparer.js'
import { createVizMSEStatusDetail } from './messages.js'
import { VizMSECommand, VizMSECommandType, VizMSECommandWithContext, VizMSEState } from './types.js'
import { VizMSEManager } from './vizMSEManager.js'

/**
 * This class is used to interface with a vizRT Media Sequence Editor, through the v-connection library.
 * It features playing both "internal" graphics element and vizPilot elements.
 */
export class VizMSEDevice implements Device<VizMSEDeviceTypes, VizMSEState, VizMSECommandWithContext> {
	private _vizMSE?: MSE
	private _vizmseManager?: VizMSEManager

	private _initOptions?: VizMSEOptions
	private _vizMSEConnected = false
	private _terminated = false

	private readonly _elementPreparer: VizMSEElementPreparer

	/** The last command of each layer, for any layers which have commands in progress */
	private readonly _layerQueues = new Map<string, Promise<void>>()

	constructor(protected context: DeviceContextAPI<VizMSEDeviceTypes, VizMSEState>) {
		this._elementPreparer = new VizMSEElementPreparer(
			() => this.context.getCurrentTime(),
			(command) => {
				this.sendCommand(wrapCommand(command)).catch((e) =>
					this.context.logger.error('VizMSE: Failed to prepare element', e)
				)
			}
		)
	}

	async init(initOptions: VizMSEOptions): Promise<boolean> {
		this._initOptions = initOptions
		if (!this._initOptions.host) throw new Error('VizMSE bad option: host')
		if (!this._initOptions.profile) throw new Error('VizMSE bad option: profile')

		this._vizMSE = createMSE(this._initOptions.host, this._initOptions.restPort, this._initOptions.wsPort)

		this._vizmseManager = new VizMSEManager(
			this,
			this._vizMSE,
			this._initOptions.preloadAllElements ?? false,
			this._initOptions.onlyPreloadActivePlaylist ?? false,
			this._initOptions.purgeUnknownElements ?? false,
			this._initOptions.autoLoadInternalElements ?? false,
			this._initOptions.engineRestPort,
			this._initOptions.showDirectoryPath ?? '',
			initOptions.profile,
			initOptions.playlistID
		)

		this._vizmseManager.on('connectionChanged', (connected) => this.connectionChanged(connected))
		this._vizmseManager.on('updateMediaObject', (docId: string, doc: MediaObject | null) =>
			this.context.updateMediaObject(this.context.deviceId, docId, doc)
		)
		this._vizmseManager.on('clearMediaObjects', () => this.context.clearMediaObjects(this.context.deviceId))

		this._vizmseManager.on('info', (str) => this.context.logger.info('VizMSE: ' + str))
		this._vizmseManager.on('warning', (str) => this.context.logger.warning('VizMSE: ' + str))
		this._vizmseManager.on('error', (e) =>
			this.context.logger.error('VizMSE', typeof e === 'string' ? new Error(e) : e)
		)
		this._vizmseManager.on('debug', (...args) => this.context.logger.debug(...args))

		// Nothing has been sent until now, so make sure that the current state gets sent
		this._vizmseManager.on('initialized', () => this._resetState())

		this._vizmseManager
			.initializeRundown(undefined)
			.catch((e) => this.context.logger.error('Failed to initialise Viz Rundown', e))

		return true
	}

	/**
	 * Terminates the device safely such that things can be garbage collected.
	 */
	async terminate(): Promise<void> {
		this._terminated = true
		this._elementPreparer.clear()

		const manager = this._vizmseManager
		if (manager) {
			delete this._vizmseManager
			try {
				await manager.terminate()
			} finally {
				manager.removeAllListeners()
				// Anything which is still in progress is likely to fail now. An unhandled 'error' event would be thrown
				manager.on('error', () => null)
			}
		}
	}

	get connected(): boolean {
		return this._vizMSEConnected
	}

	convertTimelineStateToDeviceState(
		timelineState: DeviceTimelineState<TSRTimelineContent>,
		mappings: Mappings<SomeMappingVizMSE>
	): VizMSEState {
		const manager = this._vizmseManager
		if (!manager?.initialized) {
			// Show names can't be resolved yet. The state will be sent again once this is initialized
			this.context.logger.warning('VizMSE.v-connection not initialized yet')
			return { time: timelineState.time, layer: {} }
		}

		const state = convertStateToVizMSE(
			timelineState,
			mappings,
			(showName) => manager.resolveShowNameToId(showName),
			this.context.logger
		)

		this._elementPreparer.handleState(state)

		return state
	}

	/**
	 * Compares the new timeline-state with the old one, and generates commands to account for the difference
	 */
	diffStates(oldState: VizMSEState | undefined, newState: VizMSEState): Array<VizMSECommandWithContext> {
		if (!this._initOptions) throw new Error('VizMSE not initialized yet')

		return diffVizMSEStates(oldState, newState, this._initOptions, this.context.logger).map(wrapCommand)
	}

	/**
	 * Sends commands to the VizMSE server
	 */
	async sendCommand(cwc: VizMSECommandWithContext): Promise<void> {
		const { command } = cwc

		if (command.type === VizMSECommandType.TAKE_ELEMENT && !command.fromLookahead && command.layerId) {
			this._vizmseManager?.clearAllWaitWithLayer(command.layerId)
		}

		// The commands of a layer must be executed in order. The StateHandler only guarantees that within a single state,
		// but a command can take longer than that (such as a delayed out, or an element which is slow to be created)
		const queueId = command.layerId ?? ''
		const previousCommand = this._layerQueues.get(queueId) ?? Promise.resolve()
		const thisCommand = previousCommand.then(async () => this._executeCommand(cwc))
		this._layerQueues.set(queueId, thisCommand)

		await thisCommand

		if (this._layerQueues.get(queueId) === thisCommand) this._layerQueues.delete(queueId)
	}

	/** Execute a command. Any errors are reported, this will never reject */
	private async _executeCommand(cwc: VizMSECommandWithContext): Promise<void> {
		if (this._terminated) return

		this.context.logger.debug(cwc)

		try {
			if (!this._vizmseManager) throw new Error(`Not initialized yet`)

			await sendCommandToManager(this._vizmseManager, cwc.command)
		} catch (e) {
			if (this._terminated) return

			const error = e as Error
			let errorString = error?.message ? error.message : `${error}`
			if (error?.stack) {
				errorString += '\n' + error.stack
			}
			if (e instanceof HTTPClientError || e instanceof HTTPServerError) {
				errorString +=
					`\n\nPath: ${e.path}` +
					'\n\n' +
					(e.body ?? '[No request body present]') +
					`\n\nStatus: ${e.status}` +
					`\nResponse:\n ${e.response}`
			}
			this.context.commandError(new Error(errorString), cwc)
		}
	}

	/** Forget about the state of the device, so that everything on the timeline is sent again */
	private _resetState(): void {
		this._elementPreparer.clear()
		this.context.resetState()
	}

	private async _activate(payload: ActivatePayload | undefined): Promise<ActionExecutionResult> {
		if (!payload?.activeRundownPlaylistId) {
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Invalid payload'),
			}
		}
		if (!this._vizmseManager) {
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Unable to activate vizMSE, not initialized yet'),
			}
		}

		const activeRundownPlaylistId = payload.activeRundownPlaylistId
		const previousPlaylistId = this._vizmseManager.activeRundownPlaylistId

		// Note: the engines must be cleared before the state is reset, otherwise this would clear what gets sent again
		if (
			payload.clearAll &&
			activeRundownPlaylistId !== previousPlaylistId &&
			this._initOptions?.clearAllCommands?.length
		) {
			await this._clearEngines('makeReady')
		}

		await this._vizmseManager.activate(activeRundownPlaylistId)

		if (payload.clearAll) this._resetState()

		return {
			result: ActionExecutionResultCode.Ok,
		}
	}
	private async _purgeRundown(clearAll: boolean): Promise<void> {
		await this._vizmseManager?.purgeRundown(clearAll)
	}
	private async _clearEngines(timelineObjId: string): Promise<void> {
		await this._vizmseManager?.clearEngines({
			type: VizMSECommandType.CLEAR_ALL_ENGINES,
			time: this.context.getCurrentTime(),
			timelineObjId,
			channels: 'all',
			commands: this._initOptions?.clearAllCommands || [],
		})
	}
	private async _resetViz(payload: VizResetPayload | undefined): Promise<void> {
		await this._purgeRundown(true) // note - this might not be 100% necessary
		await this._clearEngines('clearAllEnginesAction')
		await this._vizmseManager?.activate(payload?.activeRundownPlaylistId)

		// lastly make sure we reset so timeline state is sent again
		this._resetState()
	}
	private async _standDown(): Promise<void> {
		if (!this._initOptions?.dontDeactivateOnStandDown) {
			await this._vizmseManager?.deactivate()
		} else {
			this._vizmseManager?.standDownActiveRundown() // because we still want to stop monitoring expectedPlayoutItems
		}
	}

	readonly actions: VizMSEActionMethods = {
		[VizMSEActions.PurgeRundown]: async () => {
			await this._purgeRundown(true)
			return { result: ActionExecutionResultCode.Ok }
		},
		[VizMSEActions.Activate]: async (payload) => {
			return this._activate(payload)
		},
		[VizMSEActions.StandDown]: async () => {
			await this._standDown()
			return { result: ActionExecutionResultCode.Ok }
		},
		[VizMSEActions.ClearAllEngines]: async () => {
			await this._clearEngines('clearAllEnginesAction')
			return { result: ActionExecutionResultCode.Ok }
		},
		[VizMSEActions.VizReset]: async (payload) => {
			await this._resetViz(payload)
			return { result: ActionExecutionResultCode.Ok }
		},
	}

	handleExpectedPlayoutItems(expectedPlayoutItems: ExpectedPlayoutItem[]): void {
		this.context.logger.debug('VIZDEBUG: handleExpectedPlayoutItems called')
		if (this._vizmseManager) {
			this.context.logger.debug('VIZDEBUG: manager exists')
			this._vizmseManager.setExpectedPlayoutItems(expectedPlayoutItems)
		}
	}

	connectionChanged(connected?: boolean): void {
		if (connected === true || connected === false) this._vizMSEConnected = connected
		if (connected === false) {
			this.context.clearMediaObjects(this.context.deviceId)
		}
		this.context.connectionChanged(this.getStatus())
	}

	getStatus(): DeviceStatusInput {
		let statusCode = StatusCode.GOOD
		const statusDetails: DeviceStatusDetail[] = []
		const deviceName = 'Viz MSE'

		if (!this._vizMSEConnected) {
			statusCode = StatusCode.BAD
			statusDetails.push(
				createVizMSEStatusDetail(VizMSEStatusCode.NOT_CONNECTED, {
					deviceName,
				})
			)
		} else if (this._vizmseManager) {
			if (this._vizmseManager.notLoadedCount > 0 || this._vizmseManager.loadingCount > 0) {
				statusCode = StatusCode.WARNING_MINOR
				statusDetails.push(
					createVizMSEStatusDetail(VizMSEStatusCode.ELEMENTS_LOADING, {
						deviceName,
						notLoadedCount: this._vizmseManager.notLoadedCount,
						loadingCount: this._vizmseManager.loadingCount,
					})
				)
			}
			if (this._vizmseManager.enginesDisconnected.length) {
				statusCode = StatusCode.BAD
				this._vizmseManager.enginesDisconnected.forEach((engine) => {
					statusDetails.push(
						createVizMSEStatusDetail(VizMSEStatusCode.ENGINE_DISCONNECTED, {
							deviceName,
							engineName: engine,
						})
					)
				})
			}
		}

		return {
			statusCode,
			statusDetails,
		}
	}
}

function wrapCommand(command: VizMSECommand): VizMSECommandWithContext {
	return {
		command,
		context: `${command.type}_${command.timelineObjId}`,
		timelineObjId: command.timelineObjId,
		queueId: command.layerId,
	}
}

async function sendCommandToManager(manager: VizMSEManager, command: VizMSECommand): Promise<void> {
	switch (command.type) {
		case VizMSECommandType.PREPARE_ELEMENT:
			return manager.prepareElement(command)
		case VizMSECommandType.CUE_ELEMENT:
			return manager.cueElement(command)
		case VizMSECommandType.TAKE_ELEMENT:
			return manager.takeElement(command)
		case VizMSECommandType.TAKEOUT_ELEMENT:
			return manager.takeoutElement(command)
		case VizMSECommandType.CONTINUE_ELEMENT:
			return manager.continueElement(command)
		case VizMSECommandType.CONTINUE_ELEMENT_REVERSE:
			return manager.continueElementReverse(command)
		case VizMSECommandType.LOAD_ALL_ELEMENTS:
			return manager.loadAllElements(command)
		case VizMSECommandType.CLEAR_ALL_ELEMENTS:
			return manager.clearAll(command)
		case VizMSECommandType.CLEAR_ALL_ENGINES:
			return manager.clearEngines(command)
		case VizMSECommandType.SET_CONCEPT:
			return manager.setConcept(command)
		case VizMSECommandType.INITIALIZE_SHOWS:
			return manager.initializeShows(command)
		case VizMSECommandType.CLEANUP_SHOWS:
			return manager.cleanupShows(command)
		default:
			// @ts-expect-error never
			throw new Error(`Unsupported command type "${command.type}"`)
	}
}
