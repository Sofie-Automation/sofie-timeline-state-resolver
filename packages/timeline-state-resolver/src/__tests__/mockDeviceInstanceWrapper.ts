import { EventEmitter } from 'node:events'

import {
	ActionExecutionResult,
	DeviceOptionsAny,
	DeviceStatus,
	Mappings,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'
import { vi } from 'vitest'
import type { DeviceEvents, DeviceTimelineState } from 'timeline-state-resolver-api'

import type { ExpectedPlayoutItem } from '../expectedPlayoutItems.js'
import type { DeviceDetails, DeviceInstanceWrapper } from '../service/DeviceInstance.js'

export const ConstructedMockDevices: Record<string, MockDeviceInstanceWrapper> = {}
export class MockDeviceInstanceWrapper
	extends EventEmitter<DeviceEvents>
	implements
		Omit<
			DeviceInstanceWrapper,
			// Private properties
			| '_device'
			| '_stateHandler'
			| '_deviceId'
			| '_deviceType'
			| '_deviceName'
			| '_instanceId'
			| '_startTime'
			| '_isActive'
			| '_logDebug'
			| '_logDebugStates'
			// EventEmitter
			| 'on'
			| 'off'
			| 'once'
			| 'addListener'
			| 'removeListener'
			| 'removeAllListeners'
			| 'setMaxListeners'
			| 'prependListener'
			| 'prependOnceListener'
		>
{
	constructor(
		public readonly deviceId: string,
		_startTime: string,
		public readonly pluginPath,
		public readonly config: DeviceOptionsAny
	) {
		super()

		// const deviceSpecs = DevicesDict[config.type]

		// if (!deviceSpecs) {
		// 	throw new Error('Could not find device of type ' + config.type)
		// }

		ConstructedMockDevices[deviceId] = this
	}

	getCurrentTime = vi.fn((): number => {
		// throw new Error('Method not implemented.')
		return Date.now()
	})

	initDevice = vi.fn(async (_activeRundownPlaylistId?: string): Promise<boolean> => {
		// throw new Error('Method not implemented.')
		return true
	})
	terminate = vi.fn(async (): Promise<void> => {
		if (!ConstructedMockDevices[this.deviceId])
			throw new Error(`Device "${this.deviceId}" has already been terminated`)
		delete ConstructedMockDevices[this.deviceId]
	})
	executeAction = vi.fn(async (_id: string, _payload?: Record<string, any>): Promise<ActionExecutionResult> => {
		throw new Error('Method not implemented.')
	})

	/** @deprecated - just here for API compatiblity with the old class */
	prepareForHandleState(): void {
		//
	}

	handleState = vi.fn((_newState: DeviceTimelineState<TSRTimelineContent>, _newMappings: Mappings<unknown>): void => {
		// throw new Error('Method not implemented.')
	})
	clearFuture = vi.fn((_t: number): void => {
		// throw new Error('Method not implemented.')
	})
	getDetails(): DeviceDetails {
		return {
			deviceId: this.deviceId,
			deviceType: this.config.type,
			deviceName: 'Mock Device',
			instanceId: 0,
			startTime: 0,

			supportsExpectedPlayoutItems: false,
			canConnect: false,
		}
	}
	handleExpectedPlayoutItems = vi.fn((_expectedPlayoutItems: ExpectedPlayoutItem[]): void => {
		throw new Error('Method not implemented.')
	})
	getStatus = vi.fn((): DeviceStatus => {
		throw new Error('Method not implemented.')
	})
	setDebugLogging = vi.fn((_value: boolean): void => {
		throw new Error('Method not implemented.')
	})
	setDebugState = vi.fn((_value: boolean): void => {
		throw new Error('Method not implemented.')
	})

	setEventSubscriptions = vi.fn((_events: string[]): void => {
		throw new Error('Method not implemented.')
	})
}

export function DiscardAllMockDevices(): void {
	for (const key of Object.keys(ConstructedMockDevices)) {
		console.log(`Disposing forgotten mock ${key}`)

		ConstructedMockDevices[key].terminate().catch((e) => {
			console.error(`Dispose mock ${key}:`, e)
		})
		delete ConstructedMockDevices[key]
	}
}
