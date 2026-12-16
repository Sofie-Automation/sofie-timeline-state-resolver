import {
	Commands as AtemCommands,
	AtemStateUtil,
	BasicAtem,
	Enums as ConnectionEnums,
	AtemState as NativeAtemState,
} from 'atem-connection'
import { AtemState, State as DeviceState } from 'atem-state'
import {
	ActionExecutionResult,
	ActionExecutionResultCode,
	AtemActionMethods,
	AtemActions,
	AtemDeviceTypes,
	AtemOptions,
	AtemStatusCode,
	AtemStatusDetail,
	Mappings,
	RunMacroPayload,
	SomeMappingAtem,
	StatusCode,
} from 'timeline-state-resolver-types'
import * as _ from 'underscore'
import type {
	CommandWithContext,
	Device,
	DeviceContextAPI,
	DeviceStatusInput,
	DeviceTimelineState,
} from 'timeline-state-resolver-api'

import { createDiffOptions } from './diffState.js'
import { createAtemStatusDetail } from './messages.js'
import {
	AnyAddressState,
	applyAddressStateToAtemState,
	AtemDeviceState,
	atemStateToAddressStates,
	diffAddressStates,
	updateFromAtemState,
} from './state.js'
import { AtemStateBuilder } from './stateBuilder.js'

export type AtemCommandWithContext = CommandWithContext<AtemCommands.ISerializableCommand[], string>

/**
 * This is a wrapper for the Atem Device. Commands to any and all atem devices will be sent through here.
 */
export class AtemDevice implements Device<AtemDeviceTypes, AtemDeviceState, AtemCommandWithContext, AnyAddressState> {
	readonly actions: AtemActionMethods = {
		[AtemActions.Resync]: this.resyncState.bind(this),
		[AtemActions.RunMacro]: this.runMacro.bind(this),
	}

	private readonly _atem = new BasicAtem()
	private _protocolVersion = ConnectionEnums.ProtocolVersion.V8_1_1
	private _connected = false // note: ideally this should be replaced by this._atem.connected
	private _host = ''

	private _atemStatus: {
		psus: Array<boolean>
	} = {
		psus: [],
	}

	constructor(protected context: DeviceContextAPI<AtemDeviceTypes, AtemDeviceState, AnyAddressState>) {
		// Nothing
	}

	/**
	 * Initiates the connection with the ATEM through the atem-connection lib
	 * and initiates Atem State lib.
	 */
	async init(options: AtemOptions): Promise<boolean> {
		this._atem.on('disconnected', () => {
			this._connected = false
			this._connectionChanged()
		})
		this._atem.on('error', (e) => this.context.logger.error('Atem', new Error(e)))

		this._atem.on('stateChanged', (state, changes) => {
			if (changes.length === 1 && changes[0] === 'displayClock.currentTime') return

			// the external device is communicating something changed, the tracker should be updated (and may fire a "blocked" event if the change is caused by someone else)
			updateFromAtemState((addr, addrState) => this.context.setAddressState(addr, addrState), state) // note - improvement can be to update depending on the actual paths that changed

			// old stuff for connection statuses/events:
			this._onAtemStateChanged(state)
		})

		this._atem.on('connected', () => {
			this._connected = true

			this._connectionChanged()

			if (this._atem.state) {
				updateFromAtemState(
					(addr, addrState) => this.context.setAddressState(addr, addrState),
					this._atem.state
				)

				// Do a state diff to get to the desired state
				this._protocolVersion = this._atem.state.info.apiVersion
				this.context.resetToState(this._atem.state)
			} else {
				// Do a state diff to at least send all the commands we know about
				this.context.resetState()
			}
		})

		// This only waits for the child thread to start, it doesn't wait for connection
		this._host = options.host
		await this._atem.connect(options.host, options.port)

		return true
	}
	/**
	 * Safely terminate everything to do with this device such that it can be
	 * garbage collected.
	 */
	async terminate(): Promise<void> {
		await this._atem.disconnect().catch(() => null)
		await this._atem.destroy().catch(() => null)
		this._atem.removeAllListeners()
	}

	private async resyncState(): Promise<ActionExecutionResult> {
		this.context.resetResolver()

		return {
			result: ActionExecutionResultCode.Ok,
		}
	}
	private async runMacro(payload: RunMacroPayload): Promise<ActionExecutionResult> {
		await this._atem.sendCommand(
			new AtemCommands.MacroActionCommand(payload.macroIndex, ConnectionEnums.MacroAction.Run)
		)

		return {
			result: ActionExecutionResultCode.Ok,
		}
	}

	get connected(): boolean {
		return this._connected
	}

	/**
	 * Convert a timeline state into an Atem state.
	 * @param timelineState The state to be converted
	 */
	convertTimelineStateToDeviceState(
		timelineState: DeviceTimelineState,
		mappings: Mappings
	): { deviceState: AtemDeviceState; addressStates: Record<string, AnyAddressState> } {
		const deviceState = AtemStateBuilder.fromTimeline(timelineState.objects, mappings) as AtemDeviceState
		const addressStates = atemStateToAddressStates(deviceState)

		return { deviceState, addressStates }
	}

	/**
	 * Get device status with structured status details.
	 */
	public getStatus(): DeviceStatusInput {
		const statusDetails: AtemStatusDetail[] = []

		if (!this._connected) {
			statusDetails.push(
				createAtemStatusDetail(AtemStatusCode.DISCONNECTED, {
					deviceName: this.context.deviceName,
					host: this._host,
				})
			)
			return {
				statusCode: StatusCode.BAD,
				statusDetails,
			}
		}

		let statusCode = StatusCode.GOOD
		const psus = this._atemStatus.psus
		psus.forEach((psu: boolean, i: number) => {
			if (!psu) {
				statusCode = StatusCode.WARNING_MAJOR
				statusDetails.push(
					createAtemStatusDetail(AtemStatusCode.PSU_FAULT, {
						deviceName: this.context.deviceName,
						host: this._host,
						psuNumber: i + 1,
						totalPsus: psus.length,
					})
				)
			}
		})

		return {
			statusCode,
			statusDetails,
		}
	}

	/**
	 * Compares the new timeline-state with the old one, and generates commands to account for the difference
	 * @param oldAtemState
	 * @param newAtemState
	 */
	diffStates(
		oldAtemState: AtemDeviceState | undefined,
		newAtemState: AtemDeviceState,
		mappings: Mappings
	): Array<AtemCommandWithContext> {
		// Skip diffing if not connected, a resolverReset will be fired upon reconnection
		if (!this._connected) return []

		// Make sure there is something to diff against
		oldAtemState = oldAtemState ?? this._atem.state ?? AtemStateUtil.Create()

		const diffOptions = createDiffOptions(mappings as Mappings<SomeMappingAtem>)
		const commands = AtemState.diffStates(this._protocolVersion, oldAtemState, newAtemState, diffOptions)

		if (commands.length > 0) {
			return [
				{
					command: commands,
					context: '',
					timelineObjId: '',
				},
			]
		} else {
			return []
		}
	}

	async sendCommand({ command, context, timelineObjId }: AtemCommandWithContext): Promise<void> {
		const cwc: AtemCommandWithContext = {
			context,
			command: command.map((c) => ({ name: c.constructor.name, ...c })),
			timelineObjId,
		}
		this.context.logger.debug(cwc)

		// Skip attempting send if not connected
		if (!this._connected) return

		try {
			await this._atem.sendCommands(command)
		} catch (error: any) {
			this.context.commandError(error, cwc)
		}
	}

	applyAddressState(state: DeviceState, _address: string, addressState: AnyAddressState): void {
		applyAddressStateToAtemState(state, addressState)
	}
	diffAddressStates(state1: AnyAddressState, state2: AnyAddressState): boolean {
		return diffAddressStates(state1, state2)
	}
	addressStateReassertsControl(
		oldState: AnyAddressState | undefined,
		newState: AnyAddressState | undefined
	): boolean {
		if (!newState) return false // undefined incoming state should never reassert

		return oldState?.controlValue !== newState.controlValue
	}

	onAddressChanged(address: string, isAhead: boolean): void {
		const meIndex = this._getMeIndexFromAddress(address)
		if (meIndex === undefined) return

		const atemState = this._atem.state
		if (!atemState) return
		const me = AtemStateUtil.getMixEffect(atemState, meIndex)
		if (!me) return

		const programInput: number = ('input' in me ? (me as any).input : me.programInput) ?? 0
		const previewInput: number = ('input' in me ? undefined : me.previewInput) ?? 0

		this.context.reportStateEvent(`me.${meIndex}.inputs`, { programInput, previewInput }, isAhead)
	}

	private _getMeIndexFromAddress(address: string): number | undefined {
		const match = address.match(/^video\.mixEffects\.(\d+)\.(pgm|base)$/)
		if (!match) return undefined
		return parseInt(match[1], 10)
	}

	private _onAtemStateChanged(newState: Readonly<NativeAtemState>) {
		const psus = newState.info.power || []

		if (!_.isEqual(this._atemStatus.psus, psus)) {
			this._atemStatus.psus = psus.slice()

			this._connectionChanged()
		}
	}
	private _connectionChanged() {
		this.context.connectionChanged(this.getStatus())
	}
}
