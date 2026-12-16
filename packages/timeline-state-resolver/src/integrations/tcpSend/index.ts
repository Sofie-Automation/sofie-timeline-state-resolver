import {
	ActionExecutionResult,
	ActionExecutionResultCode,
	DeviceStatusInput,
	StatusCode,
	TcpSendActionMethods,
	TcpSendActions,
	TcpSendCommandContent,
	TcpSendDeviceTypes,
	TcpSendOptions,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'
import _ from 'underscore'
import type {
	CommandWithContext,
	Device,
	DeviceContextAPI,
	DeviceTimelineState,
	DeviceTimelineStateObject,
} from 'timeline-state-resolver-api'

import { t } from '../../lib.js'
import { TcpConnection } from './tcpConnection.js'

export type TcpSendDeviceState = Record<string, DeviceTimelineStateObject<TSRTimelineContent>>

export type TcpSendDeviceCommand = CommandWithContext<
	{
		commandName: 'added' | 'changed' | 'removed' | 'manual'
		content: TcpSendCommandContent
		layer: string
	},
	string
>
export class TcpSendDevice implements Device<TcpSendDeviceTypes, TcpSendDeviceState, TcpSendDeviceCommand> {
	private activeLayers = new Map<string, string>()
	private _terminated = false

	private tcpConnection = new TcpConnection()

	constructor(protected context: DeviceContextAPI<TcpSendDeviceTypes, TcpSendDeviceState>) {
		// Nothing

		this.tcpConnection.on('error', (errContext, err) => {
			this.context.logger.error(errContext, err)
		})
		this.tcpConnection.on('connectionChanged', () => {
			this.context.connectionChanged(this.getStatus())
		})
	}

	async init(options: TcpSendOptions): Promise<boolean> {
		this.tcpConnection.once('connectionChanged', (connected) => {
			if (connected) {
				this.context.resetState()
			}
		})
		this.tcpConnection.activate(options)
		return true
	}
	async terminate(): Promise<void> {
		this._terminated = true
		this.activeLayers.clear()
		await this.tcpConnection.deactivate()
	}

	get connected(): boolean {
		return this.tcpConnection.connected
	}
	getStatus(): DeviceStatusInput {
		if (!this.connected) {
			return {
				statusCode: StatusCode.BAD,
				messages: [`Disconnected`],
			}
		} else {
			return {
				statusCode: StatusCode.GOOD,
				messages: [],
			}
		}
	}

	readonly actions: TcpSendActionMethods = {
		[TcpSendActions.Reconnect]: async () => {
			await this.tcpConnection.reconnect()
			return { result: ActionExecutionResultCode.Ok }
		},
		[TcpSendActions.ResetState]: async () => {
			this.actionResetState()
			return { result: ActionExecutionResultCode.Ok }
		},
		[TcpSendActions.SendTcpCommand]: async (payload) => {
			return this.actionSendTcpCommand(payload)
		},
	}

	convertTimelineStateToDeviceState(state: DeviceTimelineState<TSRTimelineContent>): TcpSendDeviceState {
		return state.objects.reduce((acc, obj) => {
			if (obj.layer) acc[obj.layer] = obj
			return acc
		}, {} as TcpSendDeviceState)
	}
	diffStates(oldState: TcpSendDeviceState | undefined, newState: TcpSendDeviceState): Array<TcpSendDeviceCommand> {
		const commands: Array<TcpSendDeviceCommand> = []

		for (const [layerKey, newLayer] of Object.entries<DeviceTimelineStateObject<TSRTimelineContent>>(newState)) {
			const oldLayer = oldState?.[layerKey]
			// added/changed
			if (newLayer.content) {
				if (!oldLayer) {
					// added!
					commands.push({
						command: {
							commandName: 'added',
							content: newLayer.content as TcpSendCommandContent,
							layer: layerKey,
						},
						context: `added: ${newLayer.id}`,
						timelineObjId: newLayer.id,
					})
				} else {
					// changed?
					if (!_.isEqual(oldLayer.content, newLayer.content)) {
						// changed!
						commands.push({
							command: {
								commandName: 'changed',
								content: newLayer.content as TcpSendCommandContent,
								layer: layerKey,
							},
							context: `changed: ${newLayer.id}`,
							timelineObjId: newLayer.id,
						})
					}
				}
			}
		}
		// removed
		for (const [layerKey, oldLayer] of Object.entries<DeviceTimelineStateObject<TSRTimelineContent>>(
			oldState ?? {}
		)) {
			const newLayer = newState[layerKey]
			if (!newLayer) {
				// removed!
				commands.push({
					command: {
						commandName: 'removed',
						content: oldLayer.content as TcpSendCommandContent,
						layer: layerKey,
					},
					context: `removed: ${oldLayer.id}`,
					timelineObjId: oldLayer.id,
				})
			}
		}
		commands.sort((a, b) => {
			const priorityDiff = (a.command.content.temporalPriority || 0) - (b.command.content.temporalPriority || 0)
			if (priorityDiff !== 0) return priorityDiff
			return a.command.layer.localeCompare(b.command.layer)
		})
		return commands
	}
	async sendCommand({ timelineObjId, context, command }: TcpSendDeviceCommand): Promise<void> {
		if (command.commandName === 'added' || command.commandName === 'changed') {
			this.activeLayers.set(command.layer, this.getActiveLayersHash(command))
		} else if (command.commandName === 'removed') {
			this.activeLayers.delete(command.layer)
		}

		if (command.layer && command.commandName !== 'manual') {
			const hash = this.activeLayers.get(command.layer)
			if (this.getActiveLayersHash(command) !== hash) return Promise.resolve() // command is no longer relevant to state
		}
		if (this._terminated) {
			return Promise.resolve()
		}

		this.context.logger.debug({ context, timelineObjId, command })

		await this.tcpConnection.sendTCPMessage(command.content.message)
	}
	private async actionSendTcpCommand(cmd?: TcpSendCommandContent): Promise<ActionExecutionResult> {
		if (!cmd)
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Failed to send command: Missing payload'),
			}
		if (!cmd.message) {
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Failed to send command: Missing message'),
			}
		}
		try {
			await this.sendCommand({
				timelineObjId: '',
				context: 'makeReady',
				command: {
					commandName: 'manual',
					content: cmd,
					layer: '',
				},
			})
		} catch (error) {
			this.context.logger.warning('Manual TCP command failed: ' + JSON.stringify(cmd))
			return {
				result: ActionExecutionResultCode.Error,
				response: t('Error when sending TCP command: {{errorMessage}}', { errorMessage: `${error}` }),
			}
		}

		return { result: ActionExecutionResultCode.Ok }
	}
	private actionResetState() {
		this.activeLayers.clear()
		this.context.resetState()
	}
	private getActiveLayersHash(command: TcpSendDeviceCommand['command']): string {
		return JSON.stringify(command.content)
	}
}
