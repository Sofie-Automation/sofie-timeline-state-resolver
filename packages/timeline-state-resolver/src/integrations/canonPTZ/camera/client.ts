import { EventEmitter } from 'node:events'
import { noop } from '../../../lib.js'
import {
	CapabilitiesQuery,
	PowerMode,
	PowerModeQuery,
	type CanonPtzCapabilities,
	type Command,
} from './commands/index.js'
import { XcError, type XcResponse, type XcTransport } from './protocol/index.js'

const PROBE_INTERVAL = 10 * 1000

export interface CanonPtzClientEvents {
	debug: [...args: unknown[]]
	/** Emitted when the connection state changes. `reason` explains a disconnect, when known. */
	connectionChanged: [connected: boolean, reason?: Error]
}

/**
 * Sends commands to one Canon PTZ camera and tracks whether it is connected.
 */
export class CanonPtzClient extends EventEmitter<CanonPtzClientEvents> {
	private _connected = false
	private _capabilities: CanonPtzCapabilities = {}
	private _capabilitiesLoading: Promise<void> | undefined
	private _pingInterval: NodeJS.Timeout | undefined
	private _checking = false

	constructor(private readonly _transport: XcTransport) {
		super()
	}

	/** Starts probing the camera. The returned promise resolves after the first check. */
	async init(): Promise<void> {
		this._pingInterval = setInterval(() => void this._check(), PROBE_INTERVAL)
		return this._check()
	}

	dispose(): void {
		if (this._pingInterval) clearInterval(this._pingInterval)
		this._pingInterval = undefined
		this._transport.dispose?.()
		this._setConnected(false)
	}

	get connected(): boolean {
		return this._connected
	}

	get capabilities(): CanonPtzCapabilities {
		return this._capabilities
	}

	async ping(): Promise<PowerMode> {
		return this.executeCommand(new PowerModeQuery())
	}

	/**
	 * Validates the command against the camera's capabilities (if defined), sends it and returns the typed result.
	 * Rejects without sending if the command is invalid.
	 */
	async executeCommand<TRes>(command: Command<TRes>): Promise<TRes> {
		// If capabilities are still loading, wait for them to finish before validating the command.
		if (command.validate && this._capabilitiesLoading !== undefined) {
			await this._capabilitiesLoading.catch(noop)
		}
		const validCommand = command.validate?.(this._capabilities) ?? command

		let response: XcResponse
		try {
			response = await this._transport.send(validCommand.serialize())
		} catch (error) {
			// httpStatus 0: no response, the camera is unreachable
			// httpStatus is set by the XcHttpTransport when the request fails in the fetch call
			if (error instanceof XcError && error.httpStatus === 0) this._setConnected(false, error)
			throw error
		}
		return validCommand.deserializeResponse(response)
	}

	private async _check(): Promise<void> {
		if (this._checking) return
		this._checking = true
		try {
			// Reload capabilities on (re)connect: the camera may have been swapped or updated
			if (!this._connected) {
				this._capabilitiesLoading = this._loadCapabilities()
				try {
					await this._capabilitiesLoading
				} finally {
					this._capabilitiesLoading = undefined
				}
			}
			const standby = (await this.ping()) === PowerMode.Standby
			this._setConnected(!standby, standby ? new Error('Camera is in standby') : undefined)
		} catch (e) {
			this.emit('debug', 'Probe failed', e)
			this._setConnected(false, e instanceof Error ? e : new Error(String(e)))
		} finally {
			this._checking = false
		}
	}

	private async _loadCapabilities(): Promise<void> {
		this._capabilities = {}
		this._capabilities = await this.executeCommand(new CapabilitiesQuery())
		this.emit('debug', 'Capabilities loaded:', this._capabilities)
	}

	private _setConnected(connected: boolean, reason?: Error): void {
		if (this._connected === connected) return
		this._connected = connected
		this.emit('connectionChanged', connected, reason)
	}
}
