import * as _ from 'underscore'
import { DeviceWithState } from './../../devices/device.js'

import {
	ActionExecutionResult,
	ActionExecutionResultCode,
	DeviceOptionsVizMSE,
	DeviceType,
	Mappings,
	MediaObject,
	TSRTimelineContent,
	VizMSEOptions,
	VizMSEActionMethods,
	VizResetPayload,
	VizMSEDeviceTypes,
	VizMSEActions,
	DeviceStatusInput,
	DeviceStatusDetail,
	StatusCode,
	DeviceTimelineState,
	VizMSEStatusCode,
} from 'timeline-state-resolver-types'

import { createMSE, MSE } from '@tv2media/v-connection'

import { DoOnTime, SendMode } from '../../devices/doOnTime.js'

import { ExpectedPlayoutItem } from '../../expectedPlayoutItems.js'
import { endTrace, startTrace, t } from '../../lib.js'
import { HTTPClientError, HTTPServerError } from '@tv2media/v-connection/dist/msehttp'
import { convertStateToVizMSE } from './convertState.js'
import { diffVizMSEStates } from './diffState.js'
import { getPrepareCommands, getPrepareTime } from './elementPreparer.js'
import { VizMSEManager } from './vizMSEManager.js'
import { createVizMSEStatusDetail } from './messages.js'
import { VizMSECommand, VizMSEState, VizMSECommandType } from './types.js'
import type { CommandWithContext } from 'timeline-state-resolver-api'

export interface DeviceOptionsVizMSEInternal extends DeviceOptionsVizMSE {
	commandReceiver?: CommandReceiver
}
export type CommandReceiver = (time: number, cmd: VizMSECommand, context: string, timelineObjId: string) => Promise<any>

/**
 * This class is used to interface with a vizRT Media Sequence Editor, through the v-connection library.
 * It features playing both "internal" graphics element and vizPilot elements.
 */
export class VizMSEDevice extends DeviceWithState<VizMSEState, VizMSEDeviceTypes, DeviceOptionsVizMSEInternal> {
	private _vizMSE?: MSE
	private _vizmseManager?: VizMSEManager

	private _commandReceiver: CommandReceiver = this._defaultCommandReceiver.bind(this)

	private _doOnTime: DoOnTime
	private _doOnTimeBurst: DoOnTime
	private _initOptions?: VizMSEOptions
	private _vizMSEConnected = false

	constructor(deviceId: string, deviceOptions: DeviceOptionsVizMSEInternal, getCurrentTime: () => Promise<number>) {
		super(deviceId, deviceOptions, getCurrentTime)

		if (deviceOptions.options) {
			if (deviceOptions.commandReceiver) this._commandReceiver = deviceOptions.commandReceiver
		}

		this._doOnTime = new DoOnTime(
			() => {
				return this.getCurrentTime()
			},
			SendMode.IN_ORDER,
			this._deviceOptions
		)
		this.handleDoOnTime(this._doOnTime, 'VizMSE')

		this._doOnTimeBurst = new DoOnTime(
			() => {
				return this.getCurrentTime()
			},
			SendMode.BURST,
			this._deviceOptions
		)
		this.handleDoOnTime(this._doOnTimeBurst, 'VizMSE.burst')
	}

	async init(initOptions: VizMSEOptions, activeRundownPlaylistId?: string): Promise<boolean> {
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
			this.emit('updateMediaObject', this.deviceId, docId, doc)
		)
		this._vizmseManager.on('clearMediaObjects', () => this.emit('clearMediaObjects', this.deviceId))

		this._vizmseManager.on('info', (str) => this.emit('info', 'VizMSE: ' + str))
		this._vizmseManager.on('warning', (str) => this.emit('warning', 'VizMSE: ' + str))
		this._vizmseManager.on('error', (e) => this.emit('error', 'VizMSE', typeof e === 'string' ? new Error(e) : e))
		this._vizmseManager.on('debug', (...args) => this.emitDebug(...args))

		this._vizmseManager
			.initializeRundown(activeRundownPlaylistId)
			.then(() => {
				// reset any states we had to re-enforce them
				this.clearStates()
				this.emit('resyncStates')
			})
			.catch((e) => this.emit('error', 'Failed to initialise Viz Rundown', e))

		return true
	}

	/**
	 * Terminates the device safely such that things can be garbage collected.
	 */
	async terminate(): Promise<void> {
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
		this._doOnTime.dispose()
		this._doOnTimeBurst.dispose()
	}
	/** Called by the Conductor a bit before a .handleState is called */
	prepareForHandleState(newStateTime: number) {
		// clear any queued commands later than this time:
		this._doOnTime.clearQueueNowAndAfter(newStateTime)
		this.cleanUpStates(0, newStateTime)
	}
	/**
	 * Generates an array of VizMSE commands by comparing the newState against the oldState, or the current device state.
	 */
	handleState(newState: DeviceTimelineState<TSRTimelineContent>, newMappings: Mappings) {
		super.onHandleState(newState, newMappings)
		// check if initialized:
		if (!this._vizmseManager || !this._vizmseManager.initialized || !this._initOptions) {
			this.emit('warning', 'VizMSE.v-connection not initialized yet')
			return
		}

		const previousStateTime = Math.max(this.getCurrentTime(), newState.time)

		const oldVizMSEState: VizMSEState = (this.getStateBefore(previousStateTime) || { state: { time: 0, layer: {} } })
			.state

		const convertTrace = startTrace(`device:convertState`, { deviceId: this.deviceId })
		const manager = this._vizmseManager
		const newVizMSEState = convertStateToVizMSE(
			newState,
			newMappings,
			(showName) => manager.resolveShowNameToId(showName),
			{ warning: (message) => this.emit('warning', message) }
		)
		this.emit('timeTrace', endTrace(convertTrace))

		const diffTrace = startTrace(`device:diffState`, { deviceId: this.deviceId })
		const commandsToAchieveState = diffVizMSEStates(oldVizMSEState, newVizMSEState, this._initOptions, {
			warning: (message) => this.emit('warning', message),
			debug: (...args) => this.emitDebug(...args),
		})
		const prepareCommands = getPrepareCommands(
			oldVizMSEState,
			newVizMSEState,
			getPrepareTime(oldVizMSEState, newVizMSEState, this.getCurrentTime())
		)
		this.emit('timeTrace', endTrace(diffTrace))

		// clear any queued commands later than this time:
		this._doOnTime.clearQueueNowAndAfter(previousStateTime)

		// add the new commands to the queue. Elements must be prepared before any commands which use them
		this._addToQueue(prepareCommands)
		this._addToQueue(commandsToAchieveState)

		// store the new state, for later use:
		this.setState(newVizMSEState, newState.time)
	}

	/**
	 * Clear any scheduled commands after this time
	 * @param clearAfterTime
	 */
	clearFuture(clearAfterTime: number) {
		this._doOnTime.clearQueueAfter(clearAfterTime)
	}
	get canConnect(): boolean {
		return true
	}
	get connected(): boolean {
		return this._vizMSEConnected
	}

	async activate(payload: Record<string, any> | undefined): Promise<ActionExecutionResult> {
		if (!payload || !payload.activeRundownPlaylistId) {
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
		const previousPlaylistId = this._vizmseManager?.activeRundownPlaylistId

		await this._vizmseManager.activate(activeRundownPlaylistId)

		if (!payload.clearAll) {
			return {
				result: ActionExecutionResultCode.Ok,
			}
		}

		this.clearStates()

		if (this._initOptions && activeRundownPlaylistId !== previousPlaylistId) {
			if (this._initOptions.clearAllCommands && this._initOptions.clearAllCommands.length) {
				await this._vizmseManager.clearEngines({
					type: VizMSECommandType.CLEAR_ALL_ENGINES,
					time: this.getCurrentTime(),
					timelineObjId: 'makeReady',
					channels: 'all',
					commands: this._initOptions.clearAllCommands,
				})
			}
		}

		return {
			result: ActionExecutionResultCode.Ok,
		}
	}
	public async purgeRundown(clearAll: boolean): Promise<void> {
		await this._vizmseManager?.purgeRundown(clearAll)
	}
	public async clearEngines(): Promise<void> {
		await this._vizmseManager?.clearEngines({
			type: VizMSECommandType.CLEAR_ALL_ENGINES,
			time: this.getCurrentTime(),
			timelineObjId: 'clearAllEnginesAction',
			channels: 'all',
			commands: this._initOptions?.clearAllCommands || [],
		})
	}
	public async resetViz(payload: VizResetPayload): Promise<void> {
		await this.purgeRundown(true) // note - this might not be 100% necessary
		await this.clearEngines()
		await this._vizmseManager?.activate(payload?.activeRundownPlaylistId)

		// lastly make sure we reset so timeline state is sent again
		this.clearStates()
		this.emit('resetResolver')
	}

	readonly actions: VizMSEActionMethods = {
		[VizMSEActions.PurgeRundown]: async () => {
			await this.purgeRundown(true)
			return { result: ActionExecutionResultCode.Ok }
		},
		[VizMSEActions.Activate]: async (payload) => {
			return this.activate(payload)
		},
		[VizMSEActions.StandDown]: async () => {
			return this.executeStandDown()
		},
		[VizMSEActions.ClearAllEngines]: async () => {
			await this.clearEngines()
			return { result: ActionExecutionResultCode.Ok }
		},
		[VizMSEActions.VizReset]: async (payload) => {
			await this.resetViz(payload)
			return { result: ActionExecutionResultCode.Ok }
		},
	}

	get deviceType() {
		return DeviceType.VIZMSE
	}
	get deviceName(): string {
		return `VizMSE ${this._vizMSE ? this._vizMSE.hostname : 'Uninitialized'}`
	}

	get queue() {
		return this._doOnTime.getQueue()
	}

	get supportsExpectedPlayoutItems(): boolean {
		return true
	}
	public handleExpectedPlayoutItems(expectedPlayoutItems: Array<ExpectedPlayoutItem>): void {
		this.emitDebug('VIZDEBUG: handleExpectedPlayoutItems called')
		if (this._vizmseManager) {
			this.emitDebug('VIZDEBUG: manager exists')
			this._vizmseManager.setExpectedPlayoutItems(expectedPlayoutItems)
		}
	}

	public getCurrentState(): VizMSEState | undefined {
		return (this.getState() || { state: undefined }).state
	}
	public connectionChanged(connected?: boolean) {
		if (connected === true || connected === false) this._vizMSEConnected = connected
		if (connected === false) {
			this.emit('clearMediaObjects', this.deviceId)
		}
		this.emit('connectionChanged', this.getStatus())
	}
	async executeStandDown(): Promise<ActionExecutionResult> {
		if (this._vizmseManager) {
			if (!this._initOptions || !this._initOptions.dontDeactivateOnStandDown) {
				await this._vizmseManager.deactivate()
			} else {
				this._vizmseManager.standDownActiveRundown() // because we still want to stop monitoring expectedPlayoutItems
			}
		}

		return {
			result: ActionExecutionResultCode.Ok,
		}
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
	private async _doCommand(command: VizMSECommand, context: string, timlineObjId: string): Promise<void> {
		const time = this.getCurrentTime()
		return this._commandReceiver(time, command, context, timlineObjId)
	}
	/**
	 * Add commands to queue, to be executed at the right time
	 */
	private _addToQueue(commandsToAchieveState: Array<VizMSECommand>) {
		_.each(commandsToAchieveState, (cmd: VizMSECommand) => {
			this._doOnTime.queue(
				cmd.time,
				cmd.layerId,
				async (c: { cmd: VizMSECommand }) => {
					return this._doCommand(c.cmd, c.cmd.type + '_' + c.cmd.timelineObjId, c.cmd.timelineObjId)
				},
				{ cmd: cmd }
			)

			this._doOnTimeBurst.queue(
				cmd.time,
				undefined,
				async (c: { cmd: VizMSECommand }) => {
					if (c.cmd.type === VizMSECommandType.TAKE_ELEMENT && !c.cmd.fromLookahead) {
						if (this._vizmseManager && c.cmd.layerId) {
							this._vizmseManager.clearAllWaitWithLayer(c.cmd.layerId)
						}
					}
					return Promise.resolve()
				},
				{ cmd: cmd }
			)
		})
	}
	/**
	 * Sends commands to the VizMSE server
	 * @param time deprecated
	 * @param cmd Command to execute
	 */
	public async _defaultCommandReceiver(
		_time: number,
		cmd: VizMSECommand,
		context: string,
		timelineObjId: string
	): Promise<any> {
		const cwc: CommandWithContext<any, any> = {
			context: context,
			timelineObjId: timelineObjId,
			command: cmd,
		}
		this.emitDebug(cwc)

		try {
			if (!this._vizmseManager) {
				throw new Error(`Not initialized yet`)
			}
			switch (cmd.type) {
				case VizMSECommandType.PREPARE_ELEMENT:
					await this._vizmseManager.prepareElement(cmd)
					break
				case VizMSECommandType.CUE_ELEMENT:
					await this._vizmseManager.cueElement(cmd)
					break
				case VizMSECommandType.TAKE_ELEMENT:
					await this._vizmseManager.takeElement(cmd)
					break
				case VizMSECommandType.TAKEOUT_ELEMENT:
					await this._vizmseManager.takeoutElement(cmd)
					break
				case VizMSECommandType.CONTINUE_ELEMENT:
					await this._vizmseManager.continueElement(cmd)
					break
				case VizMSECommandType.CONTINUE_ELEMENT_REVERSE:
					await this._vizmseManager.continueElementReverse(cmd)
					break
				case VizMSECommandType.LOAD_ALL_ELEMENTS:
					await this._vizmseManager.loadAllElements(cmd)
					break
				case VizMSECommandType.CLEAR_ALL_ELEMENTS:
					await this._vizmseManager.clearAll(cmd)
					break
				case VizMSECommandType.CLEAR_ALL_ENGINES:
					await this._vizmseManager.clearEngines(cmd)
					break
				case VizMSECommandType.SET_CONCEPT:
					await this._vizmseManager.setConcept(cmd)
					break
				case VizMSECommandType.INITIALIZE_SHOWS:
					await this._vizmseManager.initializeShows(cmd)
					break
				case VizMSECommandType.CLEANUP_SHOWS:
					await this._vizmseManager.cleanupShows(cmd)
					break
				default:
					// @ts-ignore never
					throw new Error(`Unsupported command type "${cmd.type}"`)
			}
		} catch (e) {
			const error = e as Error
			let errorString = error && error.message ? error.message : error.toString()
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
			this.emit('commandError', new Error(errorString), cwc)
		}
	}
	public ignoreWaitsInTests() {
		if (!this._vizmseManager) throw new Error('_vizmseManager not set')
		this._vizmseManager.ignoreAllWaits = true
	}
}
