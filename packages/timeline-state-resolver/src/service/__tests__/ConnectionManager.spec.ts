import { DeviceType, OSCDeviceType } from 'timeline-state-resolver-types'
import { describe, expect, test, vi } from 'vitest'

import { ConstructedMockDevices } from '../../__tests__/mockDeviceInstanceWrapper.js'
import { ConnectionManager } from '../ConnectionManager.js'
import { DevicesRegistry } from '../devicesRegistry.js'
import type { BaseRemoteDeviceIntegration } from '../remoteDeviceInstance.js'

vi.mock('../DeviceInstance.js', async () => ({
	DeviceInstanceWrapper: (await import('../../__tests__/mockDeviceInstanceWrapper.js')).MockDeviceInstanceWrapper,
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

	test('errors from the container of a device are emitted', async () => {
		const container = await new Promise<BaseRemoteDeviceIntegration<any>>((resolve) => {
			connManager.once('connectionAdded', (_id, container) => resolve(container))
			connManager.setConnections({
				osc1: {
					type: DeviceType.OSC,
					options: {
						host: '127.0.0.1',
						port: 5250,
						type: OSCDeviceType.UDP,
					},
				},
			})
		})

		const onError = vi.fn()
		connManager.on('error', onError)

		// This is emitted when the thread has an uncaught exception
		const error = new Error('Uncaught in thread')
		container.emit('error', 'threadedClass error', error)

		expect(onError).toHaveBeenCalledTimes(1)
		expect(onError).toHaveBeenCalledWith('threadedClass error', error)

		connManager.setConnections({})
	})
})
