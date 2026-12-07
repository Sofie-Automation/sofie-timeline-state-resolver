import { DeviceOptionsAny, DeviceOptionsBase, DeviceType } from 'timeline-state-resolver-types'
import { BaseRemoteDeviceIntegration, RemoteDeviceInstance } from './remoteDeviceInstance.js'
import _ from 'underscore'
import { ThreadedClassConfig } from 'threadedclass'
import { DeviceContainer } from '..//devices/deviceContainer.js'
import { assertNever } from 'atem-connection/dist/lib/atemUtil'
import { CasparCGDevice, DeviceOptionsCasparCGInternal } from '../integrations/casparCG/index.js'
import { DeviceOptionsVizMSEInternal, VizMSEDevice } from '../integrations/vizMSE/index.js'
import { ImplementedServiceDeviceTypes } from './devices.js'
import { EventEmitter } from 'node:events'
import { DeviceInstanceEvents } from './DeviceInstance.js'
import { DevicesRegistry } from './devicesRegistry.js'

interface Operation {
	operation: 'create' | 'update' | 'delete' | 'setDebug'
	id: string
}

const FREEZE_LIMIT = 5000 // how long to wait before considering the child to be unresponsive
const TERMINATE_TIMEOUT = 30000 // how long to wait for a device to terminate gracefully, before forcing it

export type ConnectionManagerEvents = ConnectionManagerIntEvents & MappedDeviceEvents
export interface ConnectionManagerIntEvents {
	info: [info: string]
	warning: [warning: string]
	error: [context: string, err?: Error]
	debug: [...debug: any[]]

	connectionAdded: [id: string, container: BaseRemoteDeviceIntegration<DeviceOptionsBase<any, any>>]
	connectionInitialised: [id: string]
	connectionRemoved: [id: string]
}
export type MappedDeviceEvents = {
	[T in keyof DeviceInstanceEvents as `connectionEvent:${T}`]: [string, ...DeviceInstanceEvents[T]]
}

export class ConnectionManager extends EventEmitter<ConnectionManagerEvents> {
	private _devicesRegistry: DevicesRegistry

	private _config: Map<string, DeviceOptionsAny> = new Map()
	private _connections: Map<string, BaseRemoteDeviceIntegration<DeviceOptionsAny>> = new Map()
	private _updating = false

	private _connectionAttempts = new Map<string, { last: number; next: number }>()
	private _nextAttempt: NodeJS.Timeout | undefined

	/** Terminations running outside of the update loop (eg after a failed init or a child crash) */
	private _pendingTerminations = new Set<Promise<void>>()
	/**
	 * Set as the very first step of destroy(), after which no new connections will be created.
	 * This can't be inferred from _destroyPromise, as that is only assigned once _destroy() first awaits, and
	 * before that it synchronously emits 'connectionRemoved', whose listeners may call setConnections()
	 */
	private _destroyed = false
	/** The in-progress or completed destroy(), so that repeated calls share it */
	private _destroyPromise: Promise<void> | undefined
	/** Set by destroy(), called by the update loop once it has removed every connection */
	private _onDestroyConnectionsRemoved: (() => void) | undefined

	constructor(devicesRegistry: DevicesRegistry) {
		super()

		this._devicesRegistry = devicesRegistry
	}

	/**
	 * Remove all connections, resolving once every child has been terminated.
	 * After this, the ConnectionManager will not create any new connections.
	 */
	public async destroy(): Promise<void> {
		if (!this._destroyPromise) this._destroyPromise = this._destroy()
		return this._destroyPromise
	}

	private async _destroy(): Promise<void> {
		this._destroyed = true

		// Let the update loop remove the connections, as it may already be partway through an update.
		// With an empty config it only has 'delete' operations, which are never held back by the retry backoff,
		// so it keeps going until no connections remain. That relies on every operation settling, which is why
		// termination is bounded by TERMINATE_TIMEOUT.
		// Set the callback before triggering the update, as with no connections it finishes synchronously.
		const connectionsRemoved = new Promise<void>((resolve) => (this._onDestroyConnectionsRemoved = resolve))
		this._config = new Map()
		this._updateConnections()
		await connectionsRemoved

		while (this._pendingTerminations.size > 0) {
			await Promise.allSettled(Array.from(this._pendingTerminations))
		}
	}

	/**
	 * Set the config options for all connections
	 */
	public setConnections(connectionsConfig: Record<string, DeviceOptionsAny>) {
		if (this._destroyed) {
			this.emit('warning', 'Ignoring setConnections, as the ConnectionManager has been destroyed')
			return
		}

		// run through and see if we need to reset any of the counters
		this._config.forEach((conf, id) => {
			const newConf = connectionsConfig[id]
			if (newConf && configHasChanged(conf, newConf)) {
				// new conf warrants an immediate retry
				this._connectionAttempts.delete(id)
			}
		})

		this._config = new Map(Object.entries<DeviceOptionsAny>(connectionsConfig))
		this._updateConnections()
	}

	public getConnections(includeUninitialized = false): Array<BaseRemoteDeviceIntegration<DeviceOptionsBase<any, any>>> {
		if (includeUninitialized) {
			return Array.from(this._connections.values())
		} else {
			return Array.from(this._connections.values()).filter((conn) => conn.initialized === true)
		}
	}

	public getConnection(
		connectionId: string,
		includeUninitialized = false
	): BaseRemoteDeviceIntegration<DeviceOptionsBase<any, any>> | undefined {
		if (includeUninitialized) {
			return this._connections.get(connectionId)
		} else {
			const connection = this._connections.get(connectionId)
			if (connection?.initialized === true) {
				return connection
			} else {
				return undefined
			}
		}
	}

	public async setDeviceEventSubscriptions(deviceId: string, events: string[]): Promise<void> {
		const connection = this.getConnection(deviceId)
		if (!connection) throw new Error(`No initialized connection found for device "${deviceId}"`)
		await connection.setEventSubscriptions(events)
	}

	/**
	 * Iterate over config and check that the existing connection has the right config, if
	 * not... recreate it
	 */
	private _updateConnections() {
		if (this._updating) return
		this._updating = true

		if (this._nextAttempt) {
			clearTimeout(this._nextAttempt)
			this._nextAttempt = undefined
		}

		const operations: Operation[] = []

		for (const [deviceId, config] of this._config.entries()) {
			// find connection
			const connection = this._connections.get(deviceId)

			if (connection) {
				// see if it should be restarted because of an update
				if (connectionConfigHasChanged(connection, config)) {
					operations.push({ operation: 'update', id: deviceId })
				} else if (
					connection.deviceOptions.debug !== config.debug ||
					connection.deviceOptions.debugState !== config.debugState
				) {
					// see if we should set the debug params
					operations.push({ operation: 'setDebug', id: deviceId })
				}
			} else {
				// create
				operations.push({ operation: 'create', id: deviceId })
			}
		}

		for (const deviceId of this._connections.keys()) {
			// find if still in config
			const config = this._config.get(deviceId)

			if (!config) {
				// not found, so it should be closed
				operations.push({ operation: 'delete', id: deviceId })
			}
		}

		const isAllowedOp = (op: Operation): boolean => {
			if (op.operation !== 'create') return true // allow non-create ops

			const nextCreate = this._connectionAttempts.get(op.id)
			if (!nextCreate || nextCreate.next < Date.now()) return true

			return false
		}
		const allowedOperations = operations.filter(isAllowedOp)

		if (operations.length === 0) {
			// no operations needed, so stop the loop
			this._updating = false

			// Only set when destroying. The config is then empty, so having nothing to do means every connection has been removed
			this._onDestroyConnectionsRemoved?.()

			return
		} else if (allowedOperations.length === 0) {
			this._updating = false

			// wait until next
			const nextTime = Array.from(this._connectionAttempts.values()).reduce((a, b) => (a.next < b.next ? a : b), {
				last: Date.now(), // not used
				next: Date.now() + 4000, // in 4 seconds
			})
			this._nextAttempt = setTimeout(() => {
				this._updateConnections()
			}, nextTime.next - Date.now())

			// there's nothing to execute right now so return
			return
		}

		Promise.allSettled(allowedOperations.map(async (op) => this.executeOperation(op)))
			.then(() => {
				this._updating = false

				// rerun the algorithm once to make sure we have no missed operations in the meanwhile
				this._updateConnections()
			})
			.catch((e) => {
				this.emit('warning', 'Error encountered while updating connections: ' + e)
			})
	}

	private async executeOperation({ operation, id }: Operation): Promise<void> {
		try {
			switch (operation) {
				case 'create':
					await this.createConnection(id)
					break
				case 'delete':
					await this.deleteConnection(id)
					break
				case 'update':
					await this.deleteConnection(id)
					await this.createConnection(id)
					break
				case 'setDebug':
					await this.setDebugForConnection(id)
					break
			}
		} catch {
			this.emit('warning', `Failed to execute "${operation} for ${id}"`)
		}
	}

	private async createConnection(id: string): Promise<void> {
		const deviceOptions = this._config.get(id)
		if (!deviceOptions) return // has been removed since, so do not create

		const lastAttempt = this._connectionAttempts.get(id)
		const last = lastAttempt?.last ?? Date.now()
		this._connectionAttempts.set(id, {
			last: Date.now(),
			next: Date.now() + Math.min(Math.max(Date.now() - last, 2000) * 2, 60 * 1000),
		}) // first retry after 4secs, double it every try, max 60s

		const threadedClassOptions: ThreadedClassConfig = {
			threadUsage: deviceOptions.threadUsage || 1,
			autoRestart: false,
			disableMultithreading: !deviceOptions.isMultiThreaded,
			instanceName: id,
			freezeLimit: FREEZE_LIMIT,
		}

		try {
			const pluginPath = this._devicesRegistry.getPluginPathForDeviceIntergration(deviceOptions.type)

			const container = await createContainer(pluginPath, deviceOptions, id, () => Date.now(), threadedClassOptions) // we rely on threadedclass to timeout if this fails

			if (!container) {
				this.emit('warning', 'Failed to create container for ' + id)
				return
			}

			if (!this._config.has(id)) {
				// removed (or destroyed, which empties the config) while the container was being created, so discard it
				await this._terminateContainer(container).catch((e) => {
					this.emit('warning', `Failed to terminate ${id} (${e})`)
				})
				return
			}

			// set up event handlers
			await this._setupDeviceListeners(id, container)

			// These callbacks can fire after this container has been removed, and possibly replaced by a new one
			// under the same id, so they must only act while it is still the registered connection
			const isCurrent = () => this._connections.get(id) === container

			container.onChildClose = () => {
				if (!isCurrent()) return

				this.emit('error', 'Connection ' + id + ' closed')
				this._connections.delete(id)
				this.emit('connectionRemoved', id)

				this._terminateOutOfBand(id, container)
			}

			this._connections.set(id, container)
			this.emit('connectionAdded', id, container)

			// trigger connection init
			this._handleConnectionInitialisation(id, container)
				.then(() => {
					if (!isCurrent()) return

					this._connectionAttempts.delete(id)
					this.emit('connectionInitialised', id)
				})
				.catch((e) => {
					// If it has already been removed, it is being (or has been) terminated, which is likely why init failed
					if (!isCurrent()) return

					this.emit('error', 'Connection ' + id + ' failed to initialise', e)
					this._connections.delete(id)
					this.emit('connectionRemoved', id)

					this._terminateOutOfBand(id, container)
				})
		} catch (e) {
			this.emit('warning', 'Failed to create connection for ' + id + ': ' + e)
		}
	}

	private async deleteConnection(id: string): Promise<void> {
		const connection = this._connections.get(id)
		if (!connection) return Promise.resolve() // already removed / never existed

		this._connections.delete(id)
		this.emit('connectionRemoved', id)

		await this._terminateContainer(connection).catch((e) => {
			this.emit('warning', `Error encountered trying to delete connection ${id}: ${e}`)
		})
	}

	/**
	 * Gracefully terminate the device, then tear down its container.
	 * If the graceful shutdown takes too long, the container is torn down regardless.
	 * This must always settle, as the update loop (and so `destroy()`) waits for it.
	 */
	private async _terminateContainer(container: BaseRemoteDeviceIntegration<DeviceOptionsAny>): Promise<void> {
		const graceful = (async () => {
			try {
				await container.device.terminate()
				await container.device.removeAllListeners()
				await container.terminate()
			} catch {
				await container.terminate()
			}
		})()
		// Don't report a late rejection after a timeout as unhandled
		graceful.catch(() => null)

		let timeout: NodeJS.Timeout | undefined
		const timedOut = new Promise<'timeout'>((resolve) => {
			timeout = setTimeout(() => resolve('timeout'), TERMINATE_TIMEOUT)
		})

		try {
			const result = await Promise.race([graceful.then(() => 'done' as const), timedOut])
			if (result === 'timeout') {
				this.emit('warning', `Failed to terminate connection ${container.deviceId} in time, forcing it`)
				await container.terminate()
			}
		} finally {
			clearTimeout(timeout)
		}
	}

	/**
	 * Terminate a container which has already been removed from `_connections`, outside of the update loop.
	 * Tracked so that `destroy()` can wait for it.
	 */
	private _terminateOutOfBand(id: string, container: BaseRemoteDeviceIntegration<DeviceOptionsAny>): void {
		const termination: Promise<void> = container
			.terminate()
			.catch((e) => {
				this.emit('warning', `Failed to terminate ${id} (${e})`)
			})
			.finally(() => {
				this._pendingTerminations.delete(termination)
				this._updateConnections()
			})
		this._pendingTerminations.add(termination)
	}

	private async setDebugForConnection(id: string): Promise<void> {
		const config = this._config.get(id)
		const connection = this._connections.get(id)
		if (!connection || !config) return

		try {
			await connection.device.setDebugLogging(config.debug ?? false)
			await connection.device.setDebugState(config.debugState ?? false)
		} catch {
			this.emit('warning', 'Failed to update debug values for ' + id)
		}
	}

	private async _handleConnectionInitialisation(id: string, container: BaseRemoteDeviceIntegration<DeviceOptionsAny>) {
		const deviceOptions = this._config.get(id)
		if (!deviceOptions) return // if the config has been removed, the connection should be removed as well so no need to init

		this.emit(
			'info',
			`Initializing connection ${id} (${container.instanceId}) of type ${DeviceType[deviceOptions.type]}...`
		)
		await container.init(deviceOptions.options, undefined)
		await container.reloadProps()
		this.emit('info', `Connection ${id} (${container.instanceId}) initialized!`)
	}

	private async _setupDeviceListeners(
		id: string,
		container: BaseRemoteDeviceIntegration<DeviceOptionsAny>
	): Promise<void> {
		const passEvent = <T extends keyof DeviceInstanceEvents>(ev: T) => {
			const evHandler: any = (...args: DeviceInstanceEvents[T]) =>
				this.emit(('connectionEvent:' + ev) as `connectionEvent:${keyof DeviceInstanceEvents}`, id, ...args)
			container.device
				.on(ev, evHandler)
				.catch((e) => this.emit('error', 'Failed to attach listener for device: ' + id + ' ' + ev, e))
		}

		passEvent('info')
		passEvent('warning')
		passEvent('error')
		passEvent('debug')
		passEvent('debugState')
		passEvent('connectionChanged')
		passEvent('resetResolver')
		passEvent('slowCommand')
		passEvent('slowSentCommand')
		passEvent('slowFulfilledCommand')
		passEvent('commandReport')
		passEvent('commandError')
		passEvent('updateMediaObject')
		passEvent('clearMediaObjects')
		passEvent('timeTrace')
		passEvent('stateEvent')
	}
}

/**
 * A config has changed if any of the options are no longer the same, taking default values into
 * consideration. In addition, the debug logging flag should be ignored as that can be changed at runtime.
 */
function connectionConfigHasChanged(
	connection: BaseRemoteDeviceIntegration<DeviceOptionsBase<any, any>>,
	config: DeviceOptionsBase<any, any>
): boolean {
	const oldConfig = connection.deviceOptions

	// now check device specific options
	return configHasChanged(oldConfig, config)
}
function configHasChanged(oldConfig: DeviceOptionsBase<any, any>, config: DeviceOptionsBase<any, any>): boolean {
	// now check device specific options
	return !_.isEqual(_.omit(oldConfig, 'debug', 'debugState'), _.omit(config, 'debug', 'debugState'))
}

function createContainer(
	pluginPath: string | null,
	deviceOptions: DeviceOptionsAny,
	deviceId: string,
	getCurrentTime: () => number,
	threadedClassOptions: ThreadedClassConfig
): Promise<BaseRemoteDeviceIntegration<DeviceOptionsBase<any, any>>> | null {
	switch (deviceOptions.type) {
		case DeviceType.CASPARCG:
			return DeviceContainer.create<DeviceOptionsCasparCGInternal, typeof CasparCGDevice>(
				'../../dist/integrations/casparCG/index.js',
				'CasparCGDevice',
				deviceId,
				deviceOptions,
				getCurrentTime,
				threadedClassOptions
			)
		case DeviceType.VIZMSE:
			return DeviceContainer.create<DeviceOptionsVizMSEInternal, typeof VizMSEDevice>(
				'../../dist/integrations/vizMSE/index.js',
				'VizMSEDevice',
				deviceId,
				deviceOptions,
				getCurrentTime,
				threadedClassOptions
			)
		case DeviceType.VMIX:
		case DeviceType.SINGULAR_LIVE:
		case DeviceType.TELEMETRICS:
		case DeviceType.PHAROS:
		case DeviceType.ABSTRACT:
		case DeviceType.ATEM:
		case DeviceType.HTTPSEND:
		case DeviceType.HTTPWATCHER:
		case DeviceType.HYPERDECK:
		case DeviceType.LAWO:
		case DeviceType.MULTI_OSC:
		case DeviceType.OGRAF:
		case DeviceType.OBS:
		case DeviceType.OSC:
		case DeviceType.PANASONIC_PTZ:
		case DeviceType.SHOTOKU:
		case DeviceType.SISYFOS:
		case DeviceType.SOFIE_CHEF:
		case DeviceType.TCPSEND:
		case DeviceType.TRICASTER:
		case DeviceType.VISCA_OVER_IP:
		case DeviceType.WEBSOCKET_CLIENT:
		case DeviceType.KAIROS:
		case DeviceType.QUANTEL:
		case DeviceType.VINDRAL_COMPOSER:
		case DeviceType.UDP_SEND: {
			ensureIsImplementedAsService(deviceOptions.type)

			// presumably this device is implemented in the new service handler
			return RemoteDeviceInstance.create(pluginPath, deviceId, deviceOptions, getCurrentTime, threadedClassOptions)
		}
		default:
			assertNever(deviceOptions)

			// this is a custom device
			return RemoteDeviceInstance.create(pluginPath, deviceId, deviceOptions, getCurrentTime, threadedClassOptions)
	}
}

function ensureIsImplementedAsService(_type: ImplementedServiceDeviceTypes): void {
	// This is a type check
}
