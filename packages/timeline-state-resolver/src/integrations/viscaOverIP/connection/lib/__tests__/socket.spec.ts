import { createSocket, RemoteInfo, Socket } from 'dgram'
import { DeviceType } from 'timeline-state-resolver-types'
import { CommandExecutor } from '../../../../../service/commandExecutor.js'
import { DevicesDict } from '../../../../../service/devices.js'
import { ViscaOverIpCommandWithContext } from '../../../diff.js'
import { CommandType, PresetOperation, ZoomDirection } from '../../enums.js'
import { ViscaUdpSocket } from '../socket.js'
import { PresetCommand, ZoomCommand } from '../../commands/visca/index.js'

const COMPLETION = [0x90, 0x51, 0xff]

const zoomCommand = new ZoomCommand(ZoomDirection.TeleVariable, 3)
const presetCommand = new PresetCommand(PresetOperation.Recall, 1)

describe('ViscaUdpSocket', () => {
	let camera: Socket
	let socket: ViscaUdpSocket
	/** Payloads of the visca commands which the camera received */
	let received: string[]
	/** Payloads to reply with, for each visca command. Once empty, the camera doesn't reply */
	let replies: number[][][]
	let replyToReset: boolean

	beforeEach(async () => {
		received = []
		replies = []
		replyToReset = true

		camera = createSocket('udp4')
		camera.on('message', (packet, remote) => {
			const type = packet.readUInt16BE(0) as CommandType
			if (type === CommandType.ControlCommand) {
				if (replyToReset) sendReply(CommandType.ControlReply, packet, remote, [0x01])
				return
			}

			received.push(packet.subarray(8).toString('hex'))
			for (const payload of replies.shift() ?? []) sendReply(CommandType.ViscaReply, packet, remote, payload)
		})
		await new Promise<void>((resolve) => camera.bind(0, '127.0.0.1', resolve))

		socket = new ViscaUdpSocket({ address: '127.0.0.1', port: camera.address().port })
	})

	afterEach(async () => {
		await socket.disconnect()
		await new Promise<void>((resolve) => camera.close(() => resolve()))
	})

	function sendReply(type: CommandType, request: Buffer, remote: RemoteInfo, payload: number[]) {
		const header = Buffer.alloc(8)
		header.writeUInt16BE(type, 0)
		header.writeUInt16BE(payload.length, 2)
		request.copy(header, 4, 4, 8) // sequence number
		camera.send(Buffer.concat([header, Buffer.from(payload)]), remote.port, remote.address)
	}

	async function connect() {
		const connected = new Promise<void>((resolve) => socket.once('connected', resolve))
		socket.connect()
		await connected
	}

	it('rejects a command which times out, and continues with the next', async () => {
		await connect()
		socket['_inFlightTimeout'] = 10
		socket['_maxRetries'] = 1
		const first = socket.sendCommand(presetCommand)
		const second = socket.sendCommand(zoomCommand)
		replies = [[], [], [], [COMPLETION]]

		await expect(first).rejects.toThrow('Timed out')
		await expect(second).resolves.toBeUndefined()
		expect(new Set(received).size).toBe(2)
	})

	it('rejects a command which is interrupted by a control reply', async () => {
		await connect()
		const command = socket.sendCommand(zoomCommand).catch((e: Error) => e.message)
		socket['_receivePacket'](Buffer.from([0x02, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x01]), {})

		expect(await command).toBe('Unexpected reply')
	})

	it('sends the commands of successive states in order', async () => {
		await connect()
		replies = [[COMPLETION], [COMPLETION], [COMPLETION]]

		const newPresetCommand = new PresetCommand(PresetOperation.Recall, 2)
		const wrap = (command: ViscaOverIpCommandWithContext['command']): ViscaOverIpCommandWithContext => ({
			command,
			context: '',
			timelineObjId: '',
		})
		const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
		const executor = new CommandExecutor<unknown, ViscaOverIpCommandWithContext>(
			logger,
			DevicesDict[DeviceType.VISCA_OVER_IP].executionMode({}),
			async ({ command }) => {
				await socket.sendCommand(command)
			}
		)

		// The StateHandler doesn't wait for the commands of one state before executing the next
		await Promise.all([
			executor.executeCommands([wrap(zoomCommand), wrap(presetCommand)]),
			executor.executeCommands([wrap(newPresetCommand)]),
		])

		expect(logger.error).not.toHaveBeenCalled()
		expect(received).toEqual([zoomCommand, presetCommand, newPresetCommand].map((c) => c.serialize().toString('hex')))
	})

	it('rejects pending commands and stops its timers on disconnect', async () => {
		replyToReset = false
		socket.connect()
		const pending = socket.sendCommand(zoomCommand).catch((e: Error) => e.message)
		await socket.disconnect()
		expect(await pending).toBe('Disconnected')

		expect(socket['_reconnectTimer']).toBeUndefined()
		expect(socket['_retransmitTimer']).toBeUndefined()
		await expect(socket.sendCommand(zoomCommand)).rejects.toThrow('Not connected')
	})

	it('can connect again after a disconnect', async () => {
		await connect()
		await socket.disconnect()
		await connect()
		replies = [[COMPLETION]]
		await expect(socket.sendCommand(zoomCommand)).resolves.toBeUndefined()
	})

	it('survives a hostname which does not resolve', async () => {
		const log = jest.fn()
		const unresolvable = new ViscaUdpSocket({ address: 'camera.invalid', log })
		unresolvable.connect()
		await new Promise((resolve) => setTimeout(resolve, 0))
		unresolvable['_socket']!.emit('error', new Error('getaddrinfo ENOTFOUND camera.invalid'))
		await unresolvable.disconnect()

		expect(log).toHaveBeenCalledWith('socket error', 'getaddrinfo ENOTFOUND camera.invalid')
	})
})
