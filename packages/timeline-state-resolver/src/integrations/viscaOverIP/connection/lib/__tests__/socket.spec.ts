import { createSocket, RemoteInfo, Socket } from 'dgram'
import { CommandType, PresetOperation, ZoomDirection } from '../../enums.js'
import { ViscaUdpSocket } from '../socket.js'
import { PresetCommand, ZoomCommand } from '../../commands/visca/index.js'

const ACK = [0x90, 0x41, 0xff]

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
		replies = [[], [], [], [ACK]]

		await expect(first).rejects.toThrow('Timed out')
		await expect(second).resolves.toBeUndefined()
		expect(new Set(received).size).toBe(2)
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
		replies = [[ACK]]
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
