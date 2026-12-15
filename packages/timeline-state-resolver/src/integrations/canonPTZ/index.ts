import {
	DeviceStatusInput,
	DeviceStatusDetail,
	Mappings,
	CanonPTZOptions,
	StatusCode,
	TSRTimelineContent,
	CanonPTZDeviceTypes,
	CanonPTZStatusCode,
	CanonPTZActionMethods,
	CanonPTZActions,
	ActionExecutionResultCode,
	ActionExecutionResult,
	TimelineContentTypeCanonPtz,
} from 'timeline-state-resolver-types'
import type { Device, DeviceContextAPI, DeviceTimelineState } from 'timeline-state-resolver-api'
import { CanonPtzState, convertStateToPtz, getDefaultState } from './state.js'
import { CanonPtzCommandWithContext, diffStates } from './diff.js'
import { CanonPtzClient } from './camera/client.js'
import { XcHttpTransport } from './camera/protocol/index.js'
import { RecallPresetCommand } from './camera/commands/index.js'
import { assertNever, t } from '../../lib.js'
import { createCanonPTZStatusDetail } from './messages.js'

export class CanonPtzDevice implements Device<CanonPTZDeviceTypes, CanonPtzState, CanonPtzCommandWithContext> {
	private _client: CanonPtzClient | undefined
	private _host: string | undefined
	private _port: number | undefined

	constructor(protected context: DeviceContextAPI<CanonPTZDeviceTypes, CanonPtzState>) {
		// Nothing
	}

	async init(options: CanonPTZOptions): Promise<boolean> {
		this._host = options.host
		this._port = options.port

		const transport = XcHttpTransport.fromConfig(options)
		transport.on('debug', (...args) => this.context.logger.debug('Canon PTZ transport', ...args))
		transport.on('error', (e) => this.context.logger.error('Error in XcHttpTransport', e))

		this._client = new CanonPtzClient(transport)
		this._client.on('debug', (...args) => this.context.logger.debug('Canon PTZ client', ...args))
		// Report connection changes to the conductor, otherwise the status stays at whatever getStatus() returned first
		this._client.on('connectionChanged', (connected, reason) => {
			if (connected) this.context.logger.info(`Canon PTZ ${this._host}:${this._port} connected`)
			else if (reason)
				this.context.logger.warning(`Canon PTZ ${this._host}:${this._port} disconnected: ${reason.message}`)
			this.context.connectionChanged(this.getStatus())
		})
		await this._client
			.init()
			.catch((e: unknown) =>
				this.context.logger.error(
					'Failed to initialise CanonPtzClient',
					e instanceof Error ? e : new Error('Non-Error value thrown', { cause: e })
				)
			)
		return true
	}

	// Nothing to await here, but the Device interface requires terminate() to return a promise
	async terminate(): Promise<void> /* NOSONAR */ {
		this._client?.dispose()
	}

	convertTimelineStateToDeviceState(
		state: DeviceTimelineState<TSRTimelineContent>,
		newMappings: Mappings
	): CanonPtzState {
		return convertStateToPtz(state, newMappings)
	}

	diffStates(oldState: CanonPtzState | undefined, newState: CanonPtzState): Array<CanonPtzCommandWithContext> {
		return diffStates(oldState ?? getDefaultState(), newState)
	}

	async sendCommand(command: CanonPtzCommandWithContext): Promise<void> {
		this.context.logger.debug(command)

		try {
			if (!this._client) throw new Error('PTZ device not set up')
			const cmd = command.command

			const errMsg = `Unknown Canon PTZ command type: ${String(cmd.type)}`

			if (cmd.type === TimelineContentTypeCanonPtz.PRESET) {
				await this._client.executeCommand(new RecallPresetCommand(cmd.preset))
			} else {
				assertNever(cmd.type)
				throw new Error(errMsg)
			}
		} catch (e) {
			this.context.commandError(e instanceof Error ? e : new Error(String(e)), command)
		}
	}

	get connected() {
		return this._client?.connected ?? false
	}

	getStatus(): DeviceStatusInput {
		let statusCode = StatusCode.GOOD
		const statusDetails: DeviceStatusDetail[] = []
		const deviceName = 'Canon PTZ'

		if (!this._client?.connected) {
			statusCode = StatusCode.BAD
			statusDetails.push(
				createCanonPTZStatusDetail(CanonPTZStatusCode.NOT_CONNECTED, {
					deviceName,
					host: this._host,
					port: this._port,
				})
			)
		}

		return {
			statusCode,
			statusDetails,
		}
	}

	readonly actions: CanonPTZActionMethods = {
		[CanonPTZActions.RecallPreset]: async (payload) => {
			return this.safelyExecuteActionCommand(async (client) => {
				await client.executeCommand(new RecallPresetCommand(payload.presetNumber))
			})
		},
	}

	private async safelyExecuteActionCommand<TRes>(
		commandFunc: (client: CanonPtzClient) => Promise<TRes>
	): Promise<ActionExecutionResult<TRes>> {
		if (!this._client) {
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Device not connected'),
			}
		}
		try {
			const data = await commandFunc(this._client)
			return {
				result: ActionExecutionResultCode.Ok,
				resultData: data,
			}
		} catch (e) {
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Command failed: {{message}}', { message: e instanceof Error ? e.message : String(e) }),
			}
		}
	}
}
