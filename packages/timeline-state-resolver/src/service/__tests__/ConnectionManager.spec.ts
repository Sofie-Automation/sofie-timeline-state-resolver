import { DeviceOptionsAny, DeviceType, OSCDeviceType } from 'timeline-state-resolver-types'
import { ConstructedMockDevices, MockDeviceInstanceWrapper } from '../../__tests__/mockDeviceInstanceWrapper.js'
import { ConnectionManager } from '../ConnectionManager.js'
import { DevicesRegistry } from '../devicesRegistry.js'
import type { BaseRemoteDeviceIntegration } from '../remoteDeviceInstance.js'

// Mock explicitly the 'dist' version, as that is what threadedClass is being told to load
jest.mock('../../../dist/service/DeviceInstance', () => ({
	DeviceInstanceWrapper: MockDeviceInstanceWrapper,
}))
jest.mock('../DeviceInstance', () => ({
	DeviceInstanceWrapper: MockDeviceInstanceWrapper,
}))

describe('ConnectionManager', () => {
	const connManager = new ConnectionManager(new DevicesRegistry())

	test('adding/removing a device', async () => {
		let resolveAdded: undefined | (() => void) = undefined
		const psAdded = new Promise<void>((resolveCb) => (resolveAdded = resolveCb))
		connManager.on('connectionAdded', () => {
			if (resolveAdded) resolveAdded()
		})

		let resolveRemoved: undefined | (() => void) = undefined
		const psRemoved = new Promise<void>((resolveCb) => (resolveRemoved = resolveCb))
		connManager.on('connectionRemoved', () => {
			if (resolveRemoved) resolveRemoved()
		})

		connManager.setConnections({
			osc0: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port: 5250,
					type: OSCDeviceType.UDP,
				},
			},
		})

		await psAdded

		expect(ConstructedMockDevices['osc0']).toBeTruthy()

		connManager.setConnections({})

		await psRemoved

		expect(ConstructedMockDevices['osc0']).toBeFalsy()
	})

	test('destroy waits for connections to terminate', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())

		const psInitialised = new Promise<void>((resolve) => manager.once('connectionInitialised', () => resolve()))
		const psContainer = new Promise<BaseRemoteDeviceIntegration<any>>((resolve) =>
			manager.once('connectionAdded', (_id, container) => resolve(container))
		)

		manager.setConnections({
			osc1: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port: 5250,
					type: OSCDeviceType.UDP,
				},
			},
		})

		const container = await psContainer
		await psInitialised

		// Hold the container termination open until released
		let releaseTerminate: () => void = () => null
		const terminateGate = new Promise<void>((resolve) => (releaseTerminate = resolve))
		const originalTerminate = container.terminate.bind(container)
		const terminateSpy = jest.spyOn(container, 'terminate').mockImplementation(async () => {
			await terminateGate
			await originalTerminate()
		})

		let destroyed = false
		const psDestroy = manager.destroy().then(() => (destroyed = true))

		// Let everything up to the gated termination run
		await new Promise((resolve) => setTimeout(resolve, 50))
		expect(terminateSpy).toHaveBeenCalled()
		expect(destroyed).toBe(false)

		releaseTerminate()
		await psDestroy

		expect(destroyed).toBe(true)
		expect(manager.getConnections(true)).toHaveLength(0)
		expect(ConstructedMockDevices['osc1']).toBeFalsy()
	})

	test('a late init failure of a replaced connection does not remove its replacement', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())
		const onError = jest.fn()
		manager.on('error', onError)

		// Hold the init of the first container open, until it is rejected
		let rejectFirstInit: (e: Error) => void = () => null
		const containers: BaseRemoteDeviceIntegration<any>[] = []
		manager.on('connectionAdded', (_id, container) => {
			containers.push(container)
			if (containers.length === 1) {
				jest
					.spyOn(container, 'init')
					.mockImplementation(async () => new Promise<boolean>((_resolve, reject) => (rejectFirstInit = reject)))
			}
		})

		const config = (port: number): Record<string, DeviceOptionsAny> => ({
			osc5: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port,
					type: OSCDeviceType.UDP,
				},
			},
		})

		const psFirstAdded = new Promise<void>((resolve) => manager.once('connectionAdded', () => resolve()))
		manager.setConnections(config(5250))
		await psFirstAdded

		// Changing the config replaces the connection, while the first is still initialising
		const psReplacementInitialised = new Promise<void>((resolve) =>
			manager.once('connectionInitialised', () => resolve())
		)
		manager.setConnections(config(5251))
		await psReplacementInitialised
		expect(containers).toHaveLength(2)

		// The init of the first (now removed) container fails
		rejectFirstInit(new Error('Terminated'))
		await new Promise((resolve) => setTimeout(resolve, 50))

		expect(manager.getConnection('osc5', true)).toBe(containers[1])
		expect(containers).toHaveLength(2) // no third connection was created
		expect(onError).not.toHaveBeenCalled()

		await manager.destroy()
	})

	test('destroy forces termination of a device which never finishes terminating', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())
		const onWarning = jest.fn()
		manager.on('warning', onWarning)

		const psInitialised = new Promise<void>((resolve) => manager.once('connectionInitialised', () => resolve()))
		const psContainer = new Promise<BaseRemoteDeviceIntegration<any>>((resolve) =>
			manager.once('connectionAdded', (_id, container) => resolve(container))
		)

		manager.setConnections({
			osc4: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port: 5250,
					type: OSCDeviceType.UDP,
				},
			},
		})

		const container = await psContainer
		await psInitialised

		// The device hangs on terminate
		jest.spyOn(container.device, 'terminate').mockImplementation((async () => new Promise<void>(() => null)) as any)
		const containerTerminate = jest.spyOn(container, 'terminate')

		jest.useFakeTimers()
		try {
			let destroyed = false
			const psDestroy = manager.destroy().then(() => (destroyed = true))

			await jest.advanceTimersByTimeAsync(29000)
			expect(destroyed).toBe(false)
			expect(containerTerminate).not.toHaveBeenCalled()

			await jest.advanceTimersByTimeAsync(2000)
			await psDestroy

			expect(destroyed).toBe(true)
			expect(containerTerminate).toHaveBeenCalled()
			expect(onWarning).toHaveBeenCalledWith(expect.stringContaining('forcing it'))
			expect(manager.getConnections(true)).toHaveLength(0)
		} finally {
			jest.useRealTimers()
		}
	})

	test('destroy discards a connection which is still being created', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())
		const onAdded = jest.fn()
		manager.on('connectionAdded', onAdded)

		manager.setConnections({
			osc2: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port: 5250,
					type: OSCDeviceType.UDP,
				},
			},
		})
		// The container creation is now in flight
		await manager.destroy()

		expect(onAdded).not.toHaveBeenCalled()
		expect(manager.getConnections(true)).toHaveLength(0)
		expect(ConstructedMockDevices['osc2']).toBeFalsy()
	})

	test('setConnections is ignored after destroy', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())
		const onAdded = jest.fn()
		const onWarning = jest.fn()
		manager.on('connectionAdded', onAdded)
		manager.on('warning', onWarning)

		await manager.destroy()

		manager.setConnections({
			osc3: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port: 5250,
					type: OSCDeviceType.UDP,
				},
			},
		})

		await new Promise((resolve) => setTimeout(resolve, 50))

		expect(onWarning).toHaveBeenCalledWith(expect.stringContaining('destroyed'))
		expect(onAdded).not.toHaveBeenCalled()
		expect(manager.getConnections(true)).toHaveLength(0)
		expect(ConstructedMockDevices['osc3']).toBeFalsy()
	})

	test('setConnections from a listener during destroy is ignored', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())
		const config: Record<string, DeviceOptionsAny> = {
			osc6: {
				type: DeviceType.OSC,
				options: {
					host: '127.0.0.1',
					port: 5250,
					type: OSCDeviceType.UDP,
				},
			},
		}

		const psInitialised = new Promise<void>((resolve) => manager.once('connectionInitialised', () => resolve()))
		manager.setConnections(config)
		await psInitialised

		// Something reacting to the removal (synchronously, from within destroy) tries to restore the config
		manager.once('connectionRemoved', () => manager.setConnections(config))
		const onAdded = jest.fn()
		manager.on('connectionAdded', onAdded)

		await manager.destroy()
		await new Promise((resolve) => setTimeout(resolve, 50))

		expect(onAdded).not.toHaveBeenCalled()
		expect(manager.getConnections(true)).toHaveLength(0)
		expect(ConstructedMockDevices['osc6']).toBeFalsy()
	})

	test('destroy resolves with no connections', async () => {
		const manager = new ConnectionManager(new DevicesRegistry())
		await expect(manager.destroy()).resolves.toBeUndefined()
	})
})
