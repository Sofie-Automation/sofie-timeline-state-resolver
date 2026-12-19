import {
	Mappings,
	DeviceType,
	TSRTimelineObj,
	TSRTimeline,
	TimelineContentTypeCasparCg,
	TimelineContentCCGMedia,
	SomeMappingAbstract,
	Mapping,
	SomeMappingCasparCG,
	MappingCasparCGType,
} from 'timeline-state-resolver-types'
import { MockTime } from './mockTime.js'
import { ThreadedClass, ThreadedClassManager } from 'threadedclass'
import { addConnections, getMockCall, removeConnections } from './lib.js'
import { setupAllMocks } from '../__mocks__/_setup-all-mocks.js'
import { Commands } from 'casparcg-connection'
import {
	MockDeviceInstanceWrapper,
	ConstructedMockDevices,
	DiscardAllMockDevices,
} from './mockDeviceInstanceWrapper.js'
import _ from 'underscore'

// Mock explicitly the 'dist' version, as that is what threadedClass is being told to load
jest.mock('../../dist/service/DeviceInstance', () => ({
	DeviceInstanceWrapper: MockDeviceInstanceWrapper,
}))
jest.mock('../service/DeviceInstance', () => ({
	DeviceInstanceWrapper: MockDeviceInstanceWrapper,
}))

import { Conductor, TimelineTriggerTimeResult } from '../conductor.js'
import type { DeviceInstanceWrapper } from '../service/DeviceInstance.js'

describe('Conductor', () => {
	const mockTime = new MockTime()
	beforeAll(() => {
		setupAllMocks()
	})
	beforeEach(() => {
		mockTime.init()
		DiscardAllMockDevices()
	})

	async function getMockDeviceWrapper(conductor: Conductor, connectionId: string): Promise<MockDeviceInstanceWrapper> {
		const deviceContainer = conductor.connectionManager.getConnection(connectionId)
		expect(deviceContainer).toBeTruthy()

		const mockDevice = ConstructedMockDevices[connectionId]
		expect(mockDevice).toBeTruthy()
		return mockDevice
	}

	test('Abstract-device functionality', async () => {
		const myLayerMapping0: Mapping<SomeMappingAbstract> = {
			device: DeviceType.ABSTRACT,
			deviceId: 'device0',
			options: {},
		}
		const myLayerMapping1: Mapping<SomeMappingAbstract> = {
			device: DeviceType.ABSTRACT,
			deviceId: 'device1',
			options: {},
		}
		const device0Mappings: Mappings = {
			myLayer0: myLayerMapping0,
		}
		const device1Mappings: Mappings = {
			myLayer1: myLayerMapping1,
		}
		const myLayerMapping: Mappings = {
			...device0Mappings,
			...device1Mappings,
		}

		const conductor = new Conductor({
			multiThreadedResolver: false,
			getCurrentTime: mockTime.getCurrentTime,
		})

		try {
			await conductor.init()
			await addConnections(conductor.connectionManager, {
				device0: {
					type: DeviceType.ABSTRACT,
					options: {},
				},
				device1: {
					type: DeviceType.ABSTRACT,
					options: {},
				},
			})

			// add something that will play in a seconds time
			const abstractThing0: TSRTimelineObj<any> = {
				id: 'a0',
				enable: {
					start: mockTime.now,
					duration: 1000,
				},
				layer: 'myLayer0',
				content: {
					deviceType: DeviceType.ABSTRACT,
					myAttr1: 'one',
					myAttr2: 'two',
				},
			}
			const abstractThing1: TSRTimelineObj<any> = {
				id: 'a1',
				enable: {
					start: mockTime.now + 1000,
					duration: 1000,
				},
				layer: 'myLayer1',
				content: {
					deviceType: DeviceType.ABSTRACT,
					myAttr1: 'three',
					myAttr2: 'four',
				},
			}

			const device0 = await getMockDeviceWrapper(conductor, 'device0')
			const device1 = await getMockDeviceWrapper(conductor, 'device1')

			// The queues should be empty
			// console.log(device0, device0.handleState)
			expect(device0.handleState).toHaveBeenCalledTimes(0)
			expect(device1.handleState).toHaveBeenCalledTimes(0)
			expect(device0.clearFuture).toHaveBeenCalledTimes(0)
			expect(device1.clearFuture).toHaveBeenCalledTimes(0)

			conductor.setTimelineAndMappings([abstractThing0, abstractThing1], myLayerMapping)

			// Move forward in time, so that all states can be queued
			await mockTime.advanceTimeTicks(500) // to time 10500

			// Ensure device0 has been fed sensible states
			expect(device0.clearFuture).toHaveBeenCalledTimes(1)
			expect(device0.handleState).toHaveBeenCalledTimes(3)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				1,
				expect.objectContaining({
					objects: [
						expect.objectContaining({
							..._.omit(abstractThing0, 'enable'),
							instance: expect.objectContaining({
								start: 10000,
								end: 11000,
							}),
						}),
					],
					time: 10005,
				}),
				device0Mappings
			)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				2,
				expect.objectContaining({
					time: 11000,
				}),
				device0Mappings
			)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				3,
				expect.objectContaining({
					objects: [],
					time: 12000,
				}),
				device0Mappings
			)

			// Ensure device1 has been fed sensible states
			expect(device1.clearFuture).toHaveBeenCalledTimes(1)
			expect(device1.handleState).toHaveBeenCalledTimes(3)
			expect(device1.handleState).toHaveBeenNthCalledWith(
				1,
				expect.objectContaining({
					objects: [],
				}),
				device1Mappings
			)
			expect(device1.handleState).toHaveBeenNthCalledWith(
				2,
				expect.objectContaining({
					objects: [
						expect.objectContaining({
							..._.omit(abstractThing1, 'enable'),
							instance: expect.objectContaining({
								start: 11000,
								end: 12000,
							}),
						}),
					],
				}),
				device1Mappings
			)
			expect(device1.handleState).toHaveBeenNthCalledWith(
				3,
				expect.objectContaining({
					objects: [],
				}),
				device1Mappings
			)

			// Remove the device
			await removeConnections(
				conductor.connectionManager,
				{
					device0: {
						type: DeviceType.ABSTRACT,
						options: {},
					},
				},
				['device1']
			)
			expect(conductor.connectionManager.getConnection('device1')).toBeFalsy()
			expect(ConstructedMockDevices['device1']).toBeFalsy()
		} finally {
			await conductor.destroy()
		}
	})

	test('the "Now" and "Callback-functionality', async () => {
		const myLayerMapping0: Mapping<SomeMappingAbstract> = {
			device: DeviceType.ABSTRACT,
			deviceId: 'device0',
			options: {},
		}
		const myLayerMapping: Mappings = {
			myLayer0: myLayerMapping0,
		}

		const conductor = new Conductor({
			multiThreadedResolver: false,
			getCurrentTime: mockTime.getCurrentTime,
		})

		try {
			await conductor.init()
			await addConnections(conductor.connectionManager, {
				device0: {
					type: DeviceType.ABSTRACT,
					options: {},
				},
			})

			// add something that will play "now"
			const abstractThing0: TSRTimelineObj<any> = {
				// will be converted from "now" to 10000
				id: 'a0',
				enable: {
					start: 'now', // 10000
					duration: 5000, // 15000
				},
				layer: 'myLayer0',
				content: {
					deviceType: DeviceType.ABSTRACT,
					myAttr1: 'one',
					myAttr2: 'two',
				},
			}
			const abstractThing1: TSRTimelineObj<any> = {
				// will cause a callback to be sent
				id: 'a1',
				enable: {
					start: '#a0.start + 300', // 10300
					duration: 5000, // 15300
				},
				layer: 'myLayer0',
				content: {
					deviceType: DeviceType.ABSTRACT,
					myAttr1: 'one',
					myAttr2: 'two',
					callBack: 'abc',
					callBackData: {
						hello: 'dude',
					},
					callBackStopped: 'abcStopped',
				},
			}
			const timeline: TSRTimeline = [abstractThing0, abstractThing1]

			// Implement the `setTimelineTriggerTime` callback
			const setTimelineTriggerTime = jest.fn((results: TimelineTriggerTimeResult) => {
				for (const trigger of results) {
					const o = timeline.find((obj) => obj.id === trigger.id)
					if (o) {
						if (Array.isArray(o.enable)) throw new Error('.enable should not be an array')
						o.enable.start = trigger.time
					}
				}
				// update the timeline:
				conductor.setTimelineAndMappings(timeline, myLayerMapping)
			})
			conductor.on('setTimelineTriggerTime', setTimelineTriggerTime)

			const timelineCallback = jest.fn()
			conductor.on('timelineCallback', timelineCallback)

			const device0 = await getMockDeviceWrapper(conductor, 'device0')

			// The queues should be empty
			expect(device0.clearFuture).toHaveBeenCalledTimes(0)
			expect(device0.handleState).toHaveBeenCalledTimes(0)

			expect(setTimelineTriggerTime).toHaveBeenCalledTimes(0)

			conductor.setTimelineAndMappings(timeline, myLayerMapping)

			// there should now be commands queued:
			await mockTime.tick()

			// the setTimelineTriggerTime event should have been emitted:
			expect(setTimelineTriggerTime).toHaveBeenCalledTimes(1)
			expect(setTimelineTriggerTime).toHaveBeenLastCalledWith([{ id: abstractThing0.id, time: 10000 }])

			// the timelineCallback event should have been emitted:
			expect(timelineCallback).toHaveBeenCalledTimes(0)

			// Move forward in time
			await mockTime.advanceTimeToTicks(10100)

			expect(device0.clearFuture).toHaveBeenCalledTimes(0)
			expect(device0.handleState).toHaveBeenCalledTimes(3)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				1, // Initial timeline
				expect.objectContaining({
					objects: [
						expect.objectContaining({
							..._.omit(abstractThing0, 'enable'),
							instance: expect.objectContaining({
								start: 10000,
								end: 10300,
							}),
						}),
					],
					time: 10000,
				}),
				myLayerMapping
			)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				2, // setTimelineTriggerTime
				expect.objectContaining({
					objects: [
						expect.objectContaining({
							..._.omit(abstractThing0, 'enable'),
							instance: expect.objectContaining({
								start: 10000,
								end: 10300,
							}),
						}),
					],
					time: 10000,
				}),
				myLayerMapping
			)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				3, // End of object
				expect.objectContaining({
					objects: [
						expect.objectContaining({
							..._.omit(abstractThing1, 'enable'),
							instance: expect.objectContaining({
								start: 10300,
								end: 15300,
							}),
						}),
					],
					time: 10300,
				}),
				myLayerMapping
			)

			device0.handleState.mockClear()

			await mockTime.advanceTimeToTicks(15500)

			expect(device0.clearFuture).toHaveBeenCalledTimes(2)
			expect(device0.handleState).toHaveBeenCalledTimes(2)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				1,
				expect.objectContaining({
					objects: [],
					time: 15300,
				}),
				myLayerMapping
			)
			expect(device0.handleState).toHaveBeenNthCalledWith(
				1,
				expect.objectContaining({
					objects: [],
					time: 15300,
				}),
				myLayerMapping
			)
		} finally {
			await conductor.destroy()
		}
	})

	test('Construction of multithreaded device', async () => {
		const myLayerMapping0: Mapping<SomeMappingAbstract> = {
			device: DeviceType.ABSTRACT,
			deviceId: 'device0',
			options: {},
		}
		const myLayerMapping: Mappings = {
			myLayer0: myLayerMapping0,
		}

		const conductor = new Conductor({
			multiThreadedResolver: false,
			getCurrentTime: mockTime.getCurrentTime,
		})
		conductor.on('error', console.error)

		try {
			await conductor.init()
			await addConnections(conductor.connectionManager, {
				device0: {
					type: DeviceType.ABSTRACT,
					options: {},
					isMultiThreaded: true,
				},
			})
			conductor.setTimelineAndMappings([], myLayerMapping)

			const connection = conductor.connectionManager.getConnection('device0')!.device
			expect(await connection.getCurrentTime()).toBeTruthy()
		} finally {
			await conductor.destroy()
		}
	}, 1500)

	test('Changing of mappings live', async () => {
		const commandReceiver0: any = jest.fn(async () => {
			return Promise.resolve()
		})

		const myLayerMapping0: Mapping<SomeMappingCasparCG> = {
			device: DeviceType.CASPARCG,
			deviceId: 'device0',
			options: {
				mappingType: MappingCasparCGType.Layer,
				channel: 1,
				layer: 10,
			},
		}
		const myLayerMapping: Mappings = {
			myLayer0: myLayerMapping0,
		}

		const conductor = new Conductor({
			multiThreadedResolver: false,
			getCurrentTime: mockTime.getCurrentTime,
		})

		await conductor.init()
		await addConnections(conductor.connectionManager, {
			device0: {
				type: DeviceType.CASPARCG,
				options: {
					host: '127.0.0.1',
				},
				commandReceiver: commandReceiver0,
			},
		})
		conductor.setTimelineAndMappings([], myLayerMapping)

		await mockTime.advanceTimeTicks(10) // just a little bit

		// add something that will play "now"
		const video0: TSRTimelineObj<TimelineContentCCGMedia> = {
			// will be converted from "now" to 10000
			id: 'a0',
			enable: {
				start: 'now', // 10000
				duration: 10000, // 20000
			},
			layer: 'myLayer0',
			content: {
				deviceType: DeviceType.CASPARCG,
				type: TimelineContentTypeCasparCg.MEDIA,

				file: 'AMB',
			},
		}

		const timeline: TSRTimeline = [video0]

		const device0Container = conductor.connectionManager.getConnection('device0')
		const device0 = device0Container!.device as ThreadedClass<DeviceInstanceWrapper>
		expect(device0).toBeTruthy()

		conductor.setTimelineAndMappings(timeline)

		// there should now be commands queued:
		// await mockTime.tick()

		await mockTime.advanceTimeToTicks(10500)

		expect(commandReceiver0).toHaveBeenCalledTimes(1)
		expect(getMockCall(commandReceiver0, 0, 1).command).toEqual(Commands.Play)
		expect(getMockCall(commandReceiver0, 0, 1).params).toMatchObject({
			clip: 'AMB',
			channel: 1,
			layer: 10,
		})

		commandReceiver0.mockClear()

		// modify the mapping:
		myLayerMapping0.options.layer = 20
		conductor.setTimelineAndMappings(conductor.timeline, myLayerMapping)

		await mockTime.advanceTimeTicks(100) // just a little bit

		expect(commandReceiver0).toHaveBeenCalledTimes(2)
		expect(getMockCall(commandReceiver0, 0, 1).command).toEqual(Commands.Clear)
		expect(getMockCall(commandReceiver0, 0, 1).params).toMatchObject({
			// clip: 'AMB',
			channel: 1,
			layer: 10,
		})
		expect(getMockCall(commandReceiver0, 1, 1).command).toEqual(Commands.Play)
		expect(getMockCall(commandReceiver0, 1, 1).params).toMatchObject({
			clip: 'AMB',
			channel: 1,
			layer: 20,
		})

		commandReceiver0.mockClear()

		// Replace the mapping altogether:
		delete myLayerMapping['myLayer0']
		const myLayerMappingNew: Mapping<SomeMappingCasparCG> = {
			device: DeviceType.CASPARCG,
			deviceId: 'device0',
			options: {
				mappingType: MappingCasparCGType.Layer,
				channel: 2,
				layer: 10,
			},
		}
		myLayerMapping['myLayerNew'] = myLayerMappingNew
		video0.layer = 'myLayerNew'
		conductor.setTimelineAndMappings(timeline, myLayerMapping)

		await mockTime.advanceTimeTicks(100) // just a little bit

		// const nææh = false
		// const DO_IT_RIGHT = nææh
		// if (DO_IT_RIGHT) {
		// 	// Note: We only expect a play command on the new channel,
		// 	// The old channel now has no mapping, and should be left alone
		// 	expect(commandReceiver0).toHaveBeenCalledTimes(1)
		// 	expect(getMockCall(commandReceiver0, 0, 1).name).toEqual('PlayCommand')
		// 	expect(getMockCall(commandReceiver0, 0, 1)).toMatchObject({
		// 		_objectParams: {
		// 			clip: 'AMB',
		// 			channel: 2,
		// 			layer: 10,
		// 		},
		// 	})
		// } else {
		expect(commandReceiver0).toHaveBeenCalledTimes(2)
		expect(getMockCall(commandReceiver0, 0, 1)).toMatchObject({
			command: Commands.Clear,
			params: {
				channel: 1,
				layer: 20,
			},
		})

		expect(getMockCall(commandReceiver0, 1, 1)).toMatchObject({
			command: Commands.Play,
			params: {
				clip: 'AMB',
				channel: 2,
				layer: 10,
			},
		})
		// }
	})

	test('estimateResolveTime', () => {
		// Ensure that the resolveTime follows a certain curve:
		expect([
			Conductor.calculateResolveTime(0, 1),
			Conductor.calculateResolveTime(50, 1),
			Conductor.calculateResolveTime(100, 1),
			Conductor.calculateResolveTime(150, 1),
			Conductor.calculateResolveTime(200, 1),
			Conductor.calculateResolveTime(500, 1),
			Conductor.calculateResolveTime(1000, 1),
			Conductor.calculateResolveTime(10000, 1),
		]).toEqual([
			20, // 0
			40, // 50
			65, // 100
			87, // 150
			106, // 200
			200, // 500
			200, // 1000
			200, // 10000
		])
	})

	describe('destroy', () => {
		const abstractMappings: Mappings = {
			myLayer0: {
				device: DeviceType.ABSTRACT,
				deviceId: 'device0',
				options: {},
			},
		}

		test('stops resolving, removes connections and destroys the resolver', async () => {
			const conductor = new Conductor({
				multiThreadedResolver: false,
				getCurrentTime: mockTime.getCurrentTime,
			})
			const destroySpy = jest.spyOn(ThreadedClassManager, 'destroy')

			try {
				await conductor.init()
				await addConnections(conductor.connectionManager, {
					device0: {
						type: DeviceType.ABSTRACT,
						options: {},
					},
				})
				conductor.setTimelineAndMappings([], abstractMappings)
				await mockTime.advanceTimeTicks(100)

				const resolver = (conductor as any)._resolver
				expect(resolver).toBeTruthy()

				await conductor.destroy()

				// Compare by identity, as a deep comparison would call into the (now closed) threadedclass proxy
				expect(destroySpy.mock.calls.some(([instance]) => instance === resolver)).toBe(true)
				expect(conductor.connectionManager.getConnections(true)).toHaveLength(0)

				// Nothing must run, or be scheduled, after destroy
				const resolveSpy = jest.spyOn(conductor as any, '_resolveTimelineInner')
				conductor.setTimelineAndMappings([], abstractMappings)
				conductor.setDatastore({})
				conductor.resetResolver()
				expect((conductor as any)._actionQueue.size).toBe(0)

				await mockTime.advanceTimeTicks(10000)
				expect(resolveSpy).not.toHaveBeenCalled()

				await expect(conductor.init()).rejects.toThrow('destroyed')
			} finally {
				destroySpy.mockRestore()
				await conductor.destroy()
			}
		})

		test('during init, discards the resolver once created', async () => {
			const conductor = new Conductor({
				multiThreadedResolver: false,
				getCurrentTime: mockTime.getCurrentTime,
			})
			const destroySpy = jest.spyOn(ThreadedClassManager, 'destroy')

			try {
				const psInit = conductor.init()
				await conductor.destroy()
				await psInit

				// init() discards the resolver, as it was created after destroy() was called
				expect(destroySpy).toHaveBeenCalledTimes(1)
				expect((conductor as any)._resolver).toBeUndefined()
				expect((conductor as any)._isInitialized).toBe(false)
			} finally {
				destroySpy.mockRestore()
			}
		})

		test('waits for a running resolve to finish before removing connections', async () => {
			const conductor = new Conductor({
				multiThreadedResolver: false,
				getCurrentTime: mockTime.getCurrentTime,
			})

			try {
				await conductor.init()
				await addConnections(conductor.connectionManager, {
					device0: {
						type: DeviceType.ABSTRACT,
						options: {},
					},
				})
				await mockTime.advanceTimeTicks(100)

				// Hold a resolve open until released
				let releaseResolve: () => void = () => null
				const resolveGate = new Promise<void>((resolve) => (releaseResolve = resolve))
				const events: string[] = []
				jest.spyOn(conductor as any, '_resolveTimelineInner').mockImplementation(async () => {
					events.push('resolve started')
					await resolveGate
					events.push('resolve finished')
					return undefined
				})
				conductor.connectionManager.on('connectionRemoved', () => events.push('connection removed'))

				conductor.setTimelineAndMappings([], abstractMappings)
				await mockTime.tick()
				expect(events).toEqual(['resolve started'])

				const psDestroy = conductor.destroy()
				await mockTime.tick()
				expect(events).toEqual(['resolve started'])

				releaseResolve()
				await psDestroy

				expect(events).toEqual(['resolve started', 'resolve finished', 'connection removed'])
			} finally {
				await conductor.destroy()
			}
		})
	})
})
