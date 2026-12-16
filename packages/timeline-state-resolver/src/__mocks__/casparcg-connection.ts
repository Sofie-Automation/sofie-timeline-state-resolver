// mock CasparCG
import { EventEmitter } from 'events'

import {
	AMCPCommand as orgAMCPCommand,
	Commands as orgCommands,
	Enum as orgEnum,
	ResponseTypes,
	SendResult,
} from 'casparcg-connection'
import { vi } from 'vitest'

const mockDo = vi.fn()

const instances: Array<BasicCasparCGAPI> = []

export const Commands = orgCommands
export const Enum = orgEnum
export type AMCPCommand = orgAMCPCommand

export class BasicCasparCGAPI extends EventEmitter {
	onConnected: (() => void) | undefined

	connected = false

	constructor() {
		super()

		setTimeout(() => {
			// simulate that we're connected
			if (this.onConnected) this.onConnected()
			this.emit('connect')
			this.connected = true
		}, 10)

		instances.push(this)
	}

	async executeCommand(command: AMCPCommand): Promise<SendResult<any>> {
		mockDo.apply(this, command)

		if (command.command === Commands.Info) {
			return Promise.resolve({
				error: undefined,
				request: Promise.resolve({
					reqId: 'mockedReq',
					command: command.command,
					responseCode: 200, // note: we may need to mock some actual responses
					data: [
						{
							channel: 1,
							format: 'pal',
							channelRate: 50,
							frameRate: 25,
							interlaced: true,
						},
						{
							channel: 2,
							format: 'pal',
							channelRate: 50,
							frameRate: 25,
							interlaced: true,
						},
						{
							channel: 3,
							format: 'pal',
							channelRate: 50,
							frameRate: 25,
							interlaced: true,
						},
					],

					type: ResponseTypes.OK,
					message: 'The command has been executed.',
				}),
			})
		}

		return Promise.resolve({
			error: undefined,
			request: Promise.resolve({
				reqId: 'mockedReq',
				command: command.command,
				responseCode: 202, // note: we may need to mock some actual responses
				data: [],

				type: ResponseTypes.OK,
				message: 'The command has been executed.',
			}),
		})
	}

	static get mockDo() {
		return mockDo
	}
	static get instances() {
		return instances
	}
}
