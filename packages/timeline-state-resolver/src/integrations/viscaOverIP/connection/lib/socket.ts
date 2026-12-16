import { createSocket, Socket } from 'dgram'
import { EventEmitter } from 'events'
import { AbstractCommand } from '../commands/index.js'
import { ConnectionState, CommandType } from '../enums.js'
import { ResetSequenceNumberCommand } from '../commands/control/resetSeqNumberCommand.js'

interface QueuedCommand {
	packetId: number
	packet: Buffer
	promise: {
		resolve: (value?: any) => void
		reject: (value?: any) => void
	}
	command: AbstractCommand
}

export class ViscaUdpSocket extends EventEmitter {
	private _debug = false
	private _reconnectTimer: NodeJS.Timeout | undefined
	private _retransmitTimer: NodeJS.Timeout | undefined
	private _connectionState!: ConnectionState

	private _localPacketId = 0
	private _maxPacketID = 0xffffffff

	private _address
	private _port = 52381
	private _socket: Socket | undefined
	private _reconnectInterval = 5000

	private _inFlightTimeout = 1000
	private _maxRetries = 5
	private _lastReceivedAt: number = Date.now()
	private _inFlight: (QueuedCommand & { lastSent: number; resent: number }) | undefined
	private _queue: Array<QueuedCommand> = []

	constructor(options: { address: string; port?: number; debug?: boolean; log?: (...args) => void }) {
		super()
		this._address = options.address || this._address
		this._port = options.port || this._port
		this._debug = options.debug || false
		this.log = options.log || this.log.bind(this)
	}

	public connect(address?: string, port?: number) {
		if (!this._socket) this._socket = this._createSocket()

		if (!this._reconnectTimer) {
			this._reconnectTimer = setInterval(() => {
				if (this._lastReceivedAt + this._reconnectInterval > Date.now()) return
				if (this._connectionState === ConnectionState.Connected) {
					this._connectionState = ConnectionState.Closed
					this.emit('disconnected', null, null)
				}
				this._localPacketId = 0
				this.log('reconnecting')
				if (this._address && this._port) {
					this.sendCommand(new ResetSequenceNumberCommand()).catch((reason) => this.log(reason))
					this._connectionState = ConnectionState.Connecting
				}
			}, this._reconnectInterval)
		}
		if (!this._retransmitTimer) {
			this._retransmitTimer = setInterval(() => this._checkForRetransmit(), 50)
		}

		if (address) {
			this._address = address
		}
		if (port) {
			this._port = port
		}

		this.sendCommand(new ResetSequenceNumberCommand()).catch((reason) => this.log(reason))
		this._connectionState = ConnectionState.Connecting
	}

	public async disconnect(): Promise<void> {
		clearInterval(this._retransmitTimer)
		clearInterval(this._reconnectTimer)
		this._retransmitTimer = undefined
		this._reconnectTimer = undefined

		// Nothing will be sent or received from here on, so don't leave any callers waiting
		const abandoned = this._inFlight ? [this._inFlight, ...this._queue] : this._queue
		this._inFlight = undefined
		this._queue = []
		for (const { promise } of abandoned) promise.reject(new Error('Disconnected'))

		const socket = this._socket
		this._socket = undefined

		const wasConnected = this._connectionState === ConnectionState.Connected
		this._connectionState = ConnectionState.Closed
		if (wasConnected) this.emit('disconnected')

		if (socket) await new Promise<void>((resolve) => socket.close(() => resolve()))
	}

	public log(..._args: any[]): void {
		// Will be re-assigned by the top-level class.
	}

	public async sendCommand<T extends AbstractCommand>(
		command: AbstractCommand
	): Promise<ReturnType<T['deserializeReply']>> {
		if (!this._socket) throw new Error('Not connected')

		const payload = command.serialize()

		const packet = Buffer.alloc(8 + payload.length)
		packet.writeUInt16BE(command.commandType, 0)
		packet.writeUInt16BE(payload.length, 2)
		packet.writeUInt32BE(this._localPacketId, 4)
		payload.copy(packet, 8)

		const queueObject: QueuedCommand = {
			command,
			packetId: this._localPacketId,
			packet,
			promise: {
				resolve: () => null,
				reject: () => null,
			},
		}
		const promise = new Promise<any>((resolve, reject) => {
			queueObject.promise = {
				resolve,
				reject,
			}
		})

		if (this._debug) this.log('QUEUE ', this._localPacketId, packet)
		this._queue.push(queueObject)

		this._sendNextPacket()

		this._localPacketId = this._localPacketId++ % this._maxPacketID

		return promise
	}

	private _createSocket(): Socket {
		const socket = createSocket('udp4')
		socket.bind()
		socket.on('message', (packet, rinfo) => this._receivePacket(packet, rinfo))
		socket.on('close', () => this.emit('disconnect'))
		// eg the hostname failed to resolve. The command will be retried and eventually time out
		socket.on('error', (err) => this.log('socket error', err.message))
		return socket
	}

	private _receivePacket(packet: Buffer, rinfo: any) {
		if (this._debug) this.log('RECV ', packet.toString('hex'), rinfo, !!this._inFlight)
		this._lastReceivedAt = Date.now()

		const type = packet.readUInt16BE(0) as CommandType
		const length = packet.readUInt32BE(4)

		if (this._debug) this.log('type', type, !!this._inFlight)
		if (type === CommandType.ViscaReply && this._inFlight) {
			// @todo: think about what resolves a command.
			if (length === 3 && packet.readUInt8(9) === 0x41) {
				// supposedly an ack
				return // completion resolves, and not ack so we skip
			} else if (length === 4 && packet.readUInt8(9) === 0x51) {
				// supposedly a completion
				this._inFlight.promise.resolve()
			} else if (length === 4 && packet.readUInt16BE(9) === 0x6002) {
				// supposedly a syntax error
				this._inFlight.promise.reject(new Error('Syntax Error'))
			} else if (length === 4 && packet.readUInt16BE(9) === 0x6141) {
				// supposedly not executable
				this._inFlight.promise.reject(new Error('Not executable'))
			} else {
				// maybe a inquisition reply?
				if (this._inFlight.command.deserializeReply) {
					this._inFlight.promise.resolve(this._inFlight.command.deserializeReply(packet.slice(8, 8 + length)))
				}
			}
		} else if (type === CommandType.ControlReply) {
			this._connectionState = ConnectionState.Connected
			this.emit('connected')

			if (this._inFlight?.command.commandType === CommandType.ControlCommand) this._inFlight.promise.resolve()
		}

		// We move on to the next command after any reply. If it wasn't settled above, then nothing else is going to
		this._inFlight?.promise.reject(new Error('Unexpected reply'))
		this._inFlight = undefined
		this._sendNextPacket()
	}

	private _sendNextPacket() {
		if (this._inFlight) return

		const packet = this._queue.shift()

		if (packet) {
			this._inFlight = {
				...packet,
				lastSent: Date.now(),
				resent: 0,
			}

			this._sendPacket(packet.packet)
		}
	}

	private _sendPacket(packet: Buffer) {
		if (this._debug) this.log('SEND ', packet)
		this._socket?.send(packet, this._port, this._address)
	}

	private _checkForRetransmit() {
		if (this._inFlight && this._inFlight.lastSent + this._inFlightTimeout < Date.now()) {
			if (this._inFlight.resent <= this._maxRetries) {
				this._inFlight.lastSent = Date.now()
				this._inFlight.resent++
				this.log('RESEND: ', this._inFlight)
				this._sendPacket(this._inFlight.packet)
			} else {
				this.log('TIMED OUT: ', this._inFlight.packet)
				// @todo: we should probably break up the connection here.
				const { promise } = this._inFlight
				this._inFlight = undefined
				promise.reject(new Error('Timed out'))
				this._sendNextPacket()
			}
		}
	}
}
