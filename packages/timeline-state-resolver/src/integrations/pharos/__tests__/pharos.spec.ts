import { EventEmitter } from 'events'

import {
	DeviceType,
	Mapping,
	Mappings,
	SomeMappingPharos,
	TimelineContentTypePharos,
} from 'timeline-state-resolver-types'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import { makeDeviceTimelineStateObject } from '../../../__mocks__/objects.js'
import { PharosDevice, PharosState } from '../index.js'
import type { Pharos, ProjectInfo } from '../connection.js'

class MockPharosApi
	extends EventEmitter
	implements
		Pick<
			Pharos,
			| 'connect'
			| 'dispose'
			| 'getProjectInfo'
			| 'releaseScene'
			| 'releaseTimeline'
			| 'pauseTimeline'
			| 'resumeTimeline'
			| 'setTimelineRate'
			| 'startScene'
			| 'startTimeline'
		>
{
	static instances: MockPharosApi[] = []
	constructor() {
		super()

		MockPharosApi.instances.push(this)
	}

	connected = false

	connect = vi.fn(async () => {
		this.connected = true

		setImmediate(() => this.emit('connected'))
	})
	dispose = vi.fn(async () => {
		this.connected = false

		setImmediate(() => this.emit('disconnected'))
	})

	getProjectInfo = vi.fn(async () => {
		return {
			author: 'Jest',
			filename: 'filename',
			name: 'Jest test mock',
			unique_id: 'abcde123',
			upload_date: '2018-10-22T08:09:02',
		} satisfies ProjectInfo
	})

	commandCalls: any[] = []
	releaseScene = vi.fn(async (scene: number, fade?: number) => {
		this.commandCalls.push({ type: 'releaseScene', scene, fade })
	})
	releaseTimeline = vi.fn(async (timeline: number, fade?: number) => {
		this.commandCalls.push({ type: 'releaseTimeline', timeline, fade })
	})
	pauseTimeline = vi.fn(async (timeline: number) => {
		this.commandCalls.push({ type: 'pauseTimeline', timeline })
	})
	resumeTimeline = vi.fn(async (timeline: number) => {
		this.commandCalls.push({ type: 'resumeTimeline', timeline })
	})
	setTimelineRate = vi.fn(async (timeline: number, rate: number) => {
		this.commandCalls.push({ type: 'setTimelineRate', timeline, rate })
	})
	startScene = vi.fn(async (scene: number, fade?: number) => {
		this.commandCalls.push({ type: 'startScene', scene, fade })
	})
	startTimeline = vi.fn(async (timeline: number, rate?: number) => {
		this.commandCalls.push({ type: 'startTimeline', timeline, rate })
	})
}
// The mock is accessed lazily, as this gets hoisted above the definition of it
vi.mock('../connection', () => ({
	get Pharos() {
		return MockPharosApi
	},
}))

describe('Pharos', () => {
	vi.mock('ws', () => null)
	beforeEach(() => {
		MockPharosApi.instances = []
	})

	afterEach(() => {
		// eslint-disable-next-line vitest/no-standalone-expect
		expect(MockPharosApi.instances).toHaveLength(1)
	})

	// Future: this tests should be rewritten to be less monolithic and more granular
	test('Scene', async () => {
		const context = getDeviceContext()
		const pharos = new PharosDevice(context)

		await pharos.init({
			host: '127.0.0.1',
		})
		expect(pharos).toBeTruthy()

		const mockApi = MockPharosApi.instances[0]
		expect(mockApi).toBeTruthy()

		const myLayerMapping0: Mapping<SomeMappingPharos> = {
			device: DeviceType.PHAROS,
			deviceId: 'myPharos',
			options: {},
		}
		const myLayerMapping: Mappings = {
			myLayer0: myLayerMapping0,
		}

		const state0: PharosState = {}
		const commands0 = pharos.diffStates(undefined, state0, myLayerMapping)
		expect(commands0).toHaveLength(0)

		const state1: PharosState = {
			myLayer0: makeDeviceTimelineStateObject({
				id: 'scene0',
				enable: {
					start: 1000,
					duration: 5000,
				},
				layer: 'myLayer0',
				content: {
					deviceType: DeviceType.PHAROS,
					type: TimelineContentTypePharos.SCENE,

					scene: 1,
				},
			}),
		}
		const commands1 = pharos.diffStates(state0, state1, myLayerMapping)
		expect(commands1).toHaveLength(1)

		for (const command of commands1) await pharos.sendCommand(command)
		expect(context.commandError).toHaveBeenCalledTimes(0)
		expect(mockApi.commandCalls).toEqual([{ type: 'startScene', scene: 1 }])
		mockApi.commandCalls = []

		const state2: PharosState = {
			myLayer0: makeDeviceTimelineStateObject({
				id: 'scene1',
				enable: {
					start: 2000,
					duration: 5000,
				},
				layer: 'myLayer0',
				content: {
					deviceType: DeviceType.PHAROS,
					type: TimelineContentTypePharos.SCENE,

					scene: 2,
				},
			}),
		}
		const commands2 = pharos.diffStates(state1, state2, myLayerMapping)
		expect(commands2).toHaveLength(2)

		for (const command of commands2) await pharos.sendCommand(command)
		expect(context.commandError).toHaveBeenCalledTimes(0)
		expect(mockApi.commandCalls).toEqual([
			{ type: 'releaseScene', scene: 1 },
			{ type: 'startScene', scene: 2 },
		])
		mockApi.commandCalls = []

		const state3: PharosState = {
			myLayer0: makeDeviceTimelineStateObject({
				id: 'scene2',
				enable: {
					start: 3000,
					duration: 1000,
				},
				layer: 'myLayer0',
				content: {
					deviceType: DeviceType.PHAROS,
					type: TimelineContentTypePharos.SCENE,

					scene: 2,
					stopped: true,
				},
			}),
		}
		const commands3 = pharos.diffStates(state2, state3, myLayerMapping)
		expect(commands3).toHaveLength(2)

		for (const command of commands3) await pharos.sendCommand(command)
		expect(context.commandError).toHaveBeenCalledTimes(0)
		expect(mockApi.commandCalls).toEqual([
			{ type: 'releaseScene', scene: 2 },
			{ type: 'releaseScene', scene: 2 },
		])
		mockApi.commandCalls = []

		const state4: PharosState = {}
		const commands4 = pharos.diffStates(state3, state4, myLayerMapping)
		expect(commands4).toHaveLength(1)

		for (const command of commands4) await pharos.sendCommand(command)
		expect(context.commandError).toHaveBeenCalledTimes(0)
		expect(mockApi.commandCalls).toEqual([{ type: 'releaseScene', scene: 2 }])
	})
})
