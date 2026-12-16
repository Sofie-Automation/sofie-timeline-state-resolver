import {
	DeviceType,
	Mappings,
	SomeMappingVizMSE,
	StatusCode,
	TimelineContentTypeVizMSE,
	TimelineContentVIZMSEAny,
	TSRTimeline,
	TSRTimelineObj,
	VizMSEActions,
	VizMSEOptions,
	VizMSEStatusCode,
	VIZMSETransitionType,
} from 'timeline-state-resolver-types'
import { Conductor } from '../../../conductor.js'
import type { ExpectedPlayoutItem } from '../../../expectedPlayoutItems.js'
import { MockTime } from '../../../__tests__/mockTime.js'
import { addConnections, awaitNextRemoval } from '../../../__tests__/lib.js'
import * as vConnection from '../../../__mocks__/v-connection.js'
import * as net from '../../../__mocks__/net.js'

/*
 * These tests run timelines through the Conductor, and verify what is sent to the MSE, and when.
 * They intentionally know nothing about how the device is implemented. They were first recorded with the implementation
 * which predates the StateHandler, so they describe the behaviour that has been proven with real hardware.
 *
 * Some words to know:
 * - MSE (Media Sequencer Engine): the server which we talk to. It controls the Viz Engines, which render the graphics.
 * - Element: a graphic, filled in with its texts. It must be created in the MSE before it can be used, which is slow.
 *   This is why it is normally done a second ahead of time.
 * - Internal element: an element which we fill in. It is made from a template, which belongs to a show.
 * - Pilot element: an element which was filled in by a journalist, in a system called Pilot. We only know its id (vcpid).
 * - Take / out: put an element on air, or remove it. Taking an element replaces what was in its place.
 * - Continue: go to the next step in the animation of an element which is on air.
 * - Cue: prepare an element to be taken, without it being visible.
 *
 * A snapshot line is `<ms since the start of the test> <what is sent> <element> <any other arguments>`, for example:
 *   1000 take UUID1/strap      An internal element, from the template 'strap' in the show 'UUID1'
 *   1000 take pilot:1@FULL1    The pilot element with id 1, on the channel 'FULL1'
 */

const { MOCK_SHOWS } = vConnection

const SHOW = MOCK_SHOWS[0].name
const SHOW_2 = MOCK_SHOWS[1].name

const MAPPINGS: Mappings<SomeMappingVizMSE> = Object.fromEntries(
	['viz0', 'viz1', 'viz_control'].map((layer) => [layer, { device: DeviceType.VIZMSE, deviceId: 'myViz', options: {} }])
)

/** Queries, which do not change anything in the MSE */
const IGNORED_METHODS = ['getElement', 'listExternalElements', 'listInternalElements']

type ContentExtras = Partial<
	Pick<TimelineContentVIZMSEAny, 'continueStep' | 'cue' | 'outTransition'> & { delayTakeAfterOutTransition: boolean }
>

function internal(templateName: string, extra?: ContentExtras, templateData: string[] = []): TimelineContentVIZMSEAny {
	return {
		deviceType: DeviceType.VIZMSE,
		type: TimelineContentTypeVizMSE.ELEMENT_INTERNAL,
		templateName,
		templateData,
		showName: SHOW,
		...extra,
	}
}
function pilot(templateVcpId: number, extra?: ContentExtras): TimelineContentVIZMSEAny {
	return {
		deviceType: DeviceType.VIZMSE,
		type: TimelineContentTypeVizMSE.ELEMENT_PILOT,
		templateVcpId,
		channelName: 'FULL1',
		...extra,
	}
}
function delayOut(delay: number): ContentExtras {
	return { outTransition: { type: VIZMSETransitionType.DELAY, delay } }
}

function describeArgs(args: any[]): string {
	return args
		.map((arg) => {
			if (arg?.vcpid) return `pilot:${arg.vcpid}@${arg.channel}`
			if (arg?.instanceName) return `${arg.showId}/${arg.instanceName.replace(/^sofieInt_(.*)_.{28}$/, '$1')}`
			return JSON.stringify(arg)
		})
		.filter((arg) => arg !== undefined)
		.join(' ')
}

describe('vizMSE timeline', () => {
	jest.mock('@tv2media/v-connection', () => vConnection)
	jest.mock('net', () => net)

	const mockTime = new MockTime()
	let conductor: Conductor | undefined

	beforeEach(() => {
		mockTime.init()
	})
	afterEach(async () => {
		vConnection.setMockBeforeRundownCall(undefined)
		vConnection.setMockBeforePing(undefined)
		net.Socket.clearMockOnNextSocket()

		await conductor?.destroy()
		await mockTime.advanceTimeTicks(100)
		conductor = undefined
		jest.clearAllTimers()
	})

	async function setup(options?: Partial<VizMSEOptions>) {
		// Note: mockTime.getCurrentTime is slightly ahead of Date.now(), but the devices use Date.now()
		const myConductor = new Conductor({ multiThreadedResolver: false, getCurrentTime: () => Date.now() })
		conductor = myConductor

		const errors: string[] = []
		const commandErrors: string[] = []
		const mediaObjects: string[] = []
		const statuses: string[] = []
		myConductor.on('error', (...args) => errors.push(args.join(' ')))
		const manager = myConductor.connectionManager
		manager.on('connectionEvent:error', (_id, ...args) => errors.push(args.join(' ')))
		manager.on('connectionEvent:commandError', (_id, error, cwc) =>
			commandErrors.push(`${cwc.context}: ${error.message.split('\n')[0]}`)
		)
		manager.on('connectionEvent:updateMediaObject', (_id, collectionId, docId, doc) =>
			mediaObjects.push(`${collectionId} ${docId} ${doc ? doc.mediaId : null}`)
		)
		manager.on('connectionEvent:clearMediaObjects', (_id, collectionId) => mediaObjects.push(`${collectionId} clear`))
		manager.on('connectionEvent:connectionChanged', (_id, status) => statuses.push(`${status.statusCode}`))
		// This is done by the playout-gateway
		manager.on('connectionEvent:resetResolver', () => myConductor.resetResolver())

		myConductor.setTimelineAndMappings([], MAPPINGS)
		await myConductor.init()
		await addConnections(manager, {
			myViz: {
				type: DeviceType.VIZMSE,
				options: {
					host: '127.0.0.1',
					playlistID: 'my-super-playlist-id',
					profile: 'profile9999',
					showDirectoryPath: 'SOFIE',
					...options,
				},
			},
		})
		await mockTime.advanceTimeToTicks(10100)

		const startTime = mockTime.now
		const mse = vConnection.getLastMockMSE()
		const device = manager.getConnection('myViz')!.device

		return {
			mse,
			device,
			errors,
			commandErrors,
			mediaObjects,
			statuses,

			/** Set the timeline. Times are relative to the start of the test */
			setTimeline: (
				objects: Array<
					[
						layer: string,
						start: number,
						end: number | null,
						content: TimelineContentVIZMSEAny,
						extra?: Partial<TSRTimelineObj<any>>,
					]
				>
			) => {
				const timeline: TSRTimeline = objects.map(([layer, start, end, content, extra]) => ({
					id: `${layer}_${start}`,
					enable: { start: startTime + start, end: end === null ? null : startTime + end },
					layer,
					content,
					...extra,
				}))
				myConductor.setTimelineAndMappings(timeline)
			},
			/** Add a Viz Engine for each channel. Returns everything which is sent to the engines */
			mockEngines: (channels: string[]): string[] => {
				mse.mockSetEngines(
					channels.map((channel) => ({
						type: 'viz',
						name: `engine_${channel}`,
						mode: '',
						status: '',
						encoding: { value: '' },
						state: {},
						renderer: { [`${channel}.host:6100`]: {} },
						publishing_point_uri: {},
						publishing_point_atom_id: {},
						info: {},
					}))
				)
				mse.mockCreateProfile(
					'profile9999',
					Object.fromEntries(channels.map((channel) => [channel, { program: { viz: { value: `engine_${channel}` } } }]))
				)

				const sentToEngines: string[] = []
				const expectSocket = () =>
					net.Socket.mockOnNextSocket((socket) => {
						expectSocket()
						let target = ''
						socket.onConnect = (port, host) => (target = `${host}:${port}`)
						socket.onWrite = (data) => {
							const [id, ...command] = data.toString().replace('\0', '').split(' ')
							sentToEngines.push(`${Date.now() - startTime} ${target} "${command.join(' ')}"`)
							setTimeout(() => socket.mockData(`${id} OK\0`), 1)
						}
					})
				expectSocket()
				return sentToEngines
			},
			/** Run until a time, relative to the start of the test */
			runUntil: async (time: number) => mockTime.advanceTimeToTicks(startTime + time),
			/** Everything which has been sent to the MSE since the last call to this, with times relative to the start of the test */
			takeSent: (): string[] => {
				const rundowns = mse.getMockRundowns()
				return rundowns.flatMap((rundown) =>
					rundown.mockCalls
						.splice(0)
						.filter((call) => !IGNORED_METHODS.includes(call.method))
						.map((call) => `${call.time - startTime} ${call.method} ${describeArgs(call.args)}`.trim())
				)
			},
		}
	}

	/** Make some rundown methods take time to be fulfilled */
	function simulateLatency(latency: Partial<Record<string, number>>) {
		vConnection.setMockBeforeRundownCall(async (call) => {
			const ms = latency[call.method]
			if (ms) await new Promise((resolve) => setTimeout(resolve, ms))
		})
	}

	describe('connection', () => {
		test.each([
			['host', { profile: 'profile9999' }],
			['profile', { host: '127.0.0.1' }],
		])('missing option: %s', async (option, options) => {
			const myConductor = new Conductor({ multiThreadedResolver: false, getCurrentTime: () => Date.now() })
			conductor = myConductor
			const onError = jest.fn()
			myConductor.on('error', onError)
			await myConductor.init()

			const manager = myConductor.connectionManager
			manager.on('error', onError)
			manager.setConnections({ myViz: { type: DeviceType.VIZMSE, options: options as any } })
			await awaitNextRemoval(manager)

			expect(onError.mock.calls.flat().join(' ')).toContain(`VizMSE bad option: ${option}`)
		})

		test('status follows the connection to the MSE', async () => {
			const { mse, device, runUntil, statuses, errors } = await setup()
			expect(await device.getStatus()).toMatchObject({ statusCode: StatusCode.GOOD, statusDetails: [] })

			statuses.length = 0
			mse.mockSetDisconnected()
			await runUntil(100)
			expect(await device.getStatus()).toMatchObject({
				statusCode: StatusCode.BAD,
				statusDetails: [{ code: VizMSEStatusCode.NOT_CONNECTED }],
			})

			mse.mockSetConnected()
			await runUntil(200)
			expect(await device.getStatus()).toMatchObject({ statusCode: StatusCode.GOOD, statusDetails: [] })

			expect(statuses).toEqual([`${StatusCode.BAD}`, `${StatusCode.GOOD}`])
			expect(errors).toEqual([])
		})
	})

	describe('removing the device', () => {
		async function removeDevice() {
			const manager = conductor!.connectionManager
			manager.setConnections({})
			await mockTime.advanceTimeTicks(100)
			expect(manager.getConnection('myViz')).toBeUndefined()
		}

		test('while the MSE is unreachable', async () => {
			let pingCount = 0
			vConnection.setMockBeforePing(async () => {
				pingCount++
				throw new Error('Mock unreachable')
			})
			const { runUntil } = await setup()
			await runUntil(10000)
			expect(pingCount).toBeGreaterThan(1) // It keeps trying

			await removeDevice()
			pingCount = 0
			await runUntil(60000)
			expect(pingCount).toBe(0)
		})

		test('while elements are waiting to be deleted', async () => {
			const { device, runUntil, takeSent } = await setup({ preloadAllElements: true })
			await device.handleExpectedPlayoutItems([
				{ templateName: 'strap', showName: SHOW, rundownId: 'r0', playlistId: 'p0' },
			])
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0' })
			await runUntil(10000)
			await device.handleExpectedPlayoutItems([])
			await runUntil(11000)
			takeSent()

			await removeDevice()
			await runUntil(60000)
			expect(takeSent()).toEqual([])
		})

		test('while a playlist is being activated', async () => {
			const { device, runUntil, errors } = await setup({ preloadAllElements: true })
			await device.handleExpectedPlayoutItems([{ vcpid: 1, channel: 'FULL1', rundownId: 'r0', playlistId: 'p0' }])
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0' })

			// Activating continues for a while in the background, which fails once the connection has been closed
			let failedCalls = 0
			vConnection.setMockBeforeRundownCall(async () => {
				failedCalls++
				throw new Error('Mock connection was closed')
			})
			await removeDevice()
			await runUntil(10000)

			// This also fails if there are any unhandled rejections, which would crash the process
			expect(failedCalls).toBeGreaterThan(0)
			expect(errors).toEqual([])
		})
	})

	describe('elements', () => {
		test('internal element is created ahead of time, then taken and taken out', async () => {
			const { setTimeline, runUntil, takeSent, commandErrors } = await setup()
			setTimeline([['viz0', 5000, 8000, internal('lowerThird', {}, ['a', 'b & c'])]])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4000 createElement UUID1/lowerThird "lowerThird" ["a","b &amp; c"]",
			  "5000 take UUID1/lowerThird",
			  "8000 out UUID1/lowerThird",
			]
		`)
			expect(commandErrors).toEqual([])
		})

		test('pilot element is created ahead of time, then taken and taken out', async () => {
			const { setTimeline, runUntil, takeSent, commandErrors } = await setup()
			setTimeline([['viz0', 5000, 8000, pilot(1337)]])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4000 createElement pilot:1337@FULL1",
			  "5000 take pilot:1337@FULL1",
			  "8000 out pilot:1337@FULL1",
			]
		`)
			expect(commandErrors).toEqual([])
		})

		test('element starting now', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 0, 2000, pilot(1337)]])
			await runUntil(3000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "5 createElement pilot:1337@FULL1",
			  "5 take pilot:1337@FULL1",
			  "2000 out pilot:1337@FULL1",
			]
		`)
		})

		test('element starting soon', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 400, 2000, pilot(1337)]])
			await runUntil(3000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "50 createElement pilot:1337@FULL1",
			  "400 take pilot:1337@FULL1",
			  "2000 out pilot:1337@FULL1",
			]
		`)
		})

		test('replacing an element does not take out the old one', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 5000, pilot(1)],
				['viz0', 5000, 5200, pilot(2)],
				['viz0', 5200, 8000, pilot(3)],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "4000 createElement pilot:2@FULL1",
			  "5000 take pilot:2@FULL1",
			  "5050 createElement pilot:3@FULL1",
			  "5200 take pilot:3@FULL1",
			  "8000 out pilot:3@FULL1",
			]
		`)
		})

		test('changes on multiple layers', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 5000, pilot(1)],
				['viz1', 3500, 5000, internal('bug')],
				['viz0', 5000, 7000, internal('strap')],
				['viz1', 6000, 7000, pilot(4)],
			])
			await runUntil(8000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "3050 createElement UUID1/bug "bug" []",
			  "3500 take UUID1/bug",
			  "4000 createElement UUID1/strap "strap" []",
			  "5000 take UUID1/strap",
			  "5000 out UUID1/bug",
			  "5050 createElement pilot:4@FULL1",
			  "6000 take pilot:4@FULL1",
			  "7000 out UUID1/strap",
			  "7000 out pilot:4@FULL1",
			]
		`)
		})

		test('cueing an element, then taking it', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 5000, pilot(1, { cue: true })],
				['viz0', 5000, 7000, pilot(1)],
			])
			await runUntil(8000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 cue pilot:1@FULL1",
			  "5000 take pilot:1@FULL1",
			  "7000 out pilot:1@FULL1",
			]
		`)
		})

		test('continueStep', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 4000, pilot(1, { continueStep: 1 })],
				['viz0', 4000, 5000, pilot(1, { continueStep: 2 })],
				['viz0', 5000, 6000, pilot(1, { continueStep: 1 })],
			])
			await runUntil(7000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "4000 continue pilot:1@FULL1",
			  "5000 continueReverse pilot:1@FULL1",
			  "6000 out pilot:1@FULL1",
			]
		`)
		})

		test('continue objects', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 9000, internal('steps')],
				[
					'viz_control',
					4000,
					4500,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.CONTINUE, reference: 'viz0' },
				],
				[
					'viz_control',
					5000,
					5500,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.CONTINUE, reference: 'viz0', direction: -1 },
				],
			])
			await runUntil(7000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement UUID1/steps "steps" []",
			  "3000 take UUID1/steps",
			  "4000 continue UUID1/steps",
			  "5000 continueReverse UUID1/steps",
			]
		`)
		})

		test('lookahead', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				[
					'viz0_lookahead',
					3000,
					5000,
					pilot(1, { cue: true }),
					{ isLookahead: true, lookaheadForLayer: 'viz0' } as Partial<TSRTimelineObj<any>>,
				],
				['viz0', 5000, 7000, pilot(1)],
			])
			await runUntil(8000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 cue pilot:1@FULL1",
			  "5000 out pilot:1@FULL1",
			  "5000 take pilot:1@FULL1",
			  "7000 out pilot:1@FULL1",
			]
		`)
		})

		test('unknown show', async () => {
			const { setTimeline, runUntil, takeSent, commandErrors } = await setup({ showDirectoryPath: 'UNKNOWN' })
			setTimeline([
				['viz0', 3000, 5000, internal('strap')],
				['viz1', 3000, 5000, pilot(1)],
			])
			await runUntil(6000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "5000 out pilot:1@FULL1",
			]
		`)
			expect(commandErrors).toEqual([])
		})
	})

	describe('out transitions', () => {
		test('out is delayed', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 3000, 5000, pilot(1, delayOut(1000))]])
			await runUntil(7000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "6000 out pilot:1@FULL1",
			]
		`)
		})

		test('takes on other layers are delayed until after the out', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 5000, pilot(1, delayOut(500))],
				['viz1', 5000, 8000, pilot(2, { delayTakeAfterOutTransition: true })],
				['viz_control', 5000, 8000, pilot(3)],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "4000 createElement pilot:3@FULL1",
			  "4000 createElement pilot:2@FULL1",
			  "5000 take pilot:3@FULL1",
			  "5500 out pilot:1@FULL1",
			  "5520 take pilot:2@FULL1",
			  "8000 out pilot:3@FULL1",
			  "8000 out pilot:2@FULL1",
			]
		`)
		})

		test('take on the same layer while the out is still delayed', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 5000, pilot(1, delayOut(1000))],
				['viz0', 5400, 8000, pilot(2)],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "6000 out pilot:1@FULL1",
			  "6000 createElement pilot:2@FULL1",
			  "6000 take pilot:2@FULL1",
			  "8000 out pilot:2@FULL1",
			]
		`)
		})

		test('take of the same element while the out is still delayed', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 3000, 5000, pilot(1, delayOut(1000))],
				['viz0', 5400, 8000, pilot(1)],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement pilot:1@FULL1",
			  "3000 take pilot:1@FULL1",
			  "6000 out pilot:1@FULL1",
			  "6000 take pilot:1@FULL1",
			  "8000 out pilot:1@FULL1",
			]
		`)
		})
	})

	describe('control objects', () => {
		test('clear all elements, then restore', async () => {
			const { setTimeline, runUntil, takeSent } = await setup({ clearAllTemplateName: 'clear_all' })
			setTimeline([
				['viz0', 1000, 8000, internal('strap')],
				['viz1', 1000, 8000, pilot(1)],
				[
					'viz_control',
					4000,
					5000,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.CLEAR_ALL_ELEMENTS, showName: SHOW },
				],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "50 createElement UUID1/strap "strap" []",
			  "50 createElement pilot:1@FULL1",
			  "1000 take UUID1/strap",
			  "1000 take pilot:1@FULL1",
			  "4000 createElement UUID1/clear_all "clear_all" []",
			  "4100 take UUID1/clear_all",
			  "5000 take UUID1/strap",
			  "5000 take pilot:1@FULL1",
			  "8000 out UUID1/strap",
			  "8000 out pilot:1@FULL1",
			]
		`)
		})

		test('clear all elements, with commands for the engines', async () => {
			const { mockEngines, setTimeline, runUntil, takeSent } = await setup({
				clearAllTemplateName: 'clear_all',
				clearAllCommands: ['RENDERER*FRONT_LAYER SET_OBJECT ', 'RENDERER SET_OBJECT '],
			})
			const sentToEngines = mockEngines(['FULL1', 'OVL1', 'WALL1'])
			setTimeline([
				['viz0', 1000, 8000, internal('strap')],
				[
					'viz_control',
					4000,
					5000,
					{
						deviceType: DeviceType.VIZMSE,
						type: TimelineContentTypeVizMSE.CLEAR_ALL_ELEMENTS,
						channelsToSendCommands: ['FULL1', 'OVL1'],
						showName: SHOW,
					},
				],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "50 createElement UUID1/strap "strap" []",
			  "1000 take UUID1/strap",
			  "4000 createElement UUID1/clear_all "clear_all" []",
			  "4100 take UUID1/clear_all",
			  "5000 take UUID1/strap",
			  "8000 out UUID1/strap",
			]
		`)
			expect(sentToEngines).toMatchInlineSnapshot(`
			[
			  "4105 FULL1.host:6100 "RENDERER*FRONT_LAYER SET_OBJECT "",
			  "4105 FULL1.host:6100 "RENDERER SET_OBJECT "",
			  "4105 OVL1.host:6100 "RENDERER*FRONT_LAYER SET_OBJECT "",
			  "4105 OVL1.host:6100 "RENDERER SET_OBJECT "",
			]
		`)
		})

		test('initialize and cleanup shows', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				[
					'viz_control',
					1000,
					3000,
					{
						deviceType: DeviceType.VIZMSE,
						type: TimelineContentTypeVizMSE.INITIALIZE_SHOWS,
						showNames: [SHOW, SHOW_2],
					},
				],
				[
					'viz_control',
					4000,
					5000,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.CLEANUP_SHOWS, showNames: [SHOW, SHOW_2] },
				],
			])
			await runUntil(6000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "1000 initializeShow "UUID1"",
			  "1000 initializeShow "UUID2"",
			  "4000 purgeInternalElements ["UUID1","UUID2"] true",
			  "4000 cleanupShow "UUID1"",
			  "4000 cleanupShow "UUID2"",
			]
		`)
		})

		test('concept', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				[
					'viz_control',
					1000,
					3000,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.CONCEPT, concept: 'news' },
				],
				[
					'viz_control',
					3000,
					5000,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.CONCEPT, concept: 'sport' },
				],
			])
			await runUntil(6000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "1000 setAlternativeConcept "news"",
			  "3000 setAlternativeConcept "sport"",
			]
		`)
		})

		test('load all elements', async () => {
			const { device, setTimeline, runUntil, takeSent } = await setup({ preloadAllElements: true })
			await device.handleExpectedPlayoutItems([
				{ vcpid: 1, channel: 'FULL1', rundownId: 'r0', playlistId: 'p0' },
				{ vcpid: 2, channel: 'FULL1', rundownId: 'r0', playlistId: 'p0' },
			])
			setTimeline([
				[
					'viz_control',
					3000,
					4000,
					{ deviceType: DeviceType.VIZMSE, type: TimelineContentTypeVizMSE.LOAD_ALL_ELEMENTS },
				],
			])
			await runUntil(8000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "0 createElement pilot:1@FULL1",
			  "0 createElement pilot:2@FULL1",
			  "3000 activate",
			  "4000 initialize pilot:1@FULL1",
			  "4000 initialize pilot:2@FULL1",
			]
		`)
		})
	})

	describe('timeline changes', () => {
		test('element removed after it was prepared, but before it was taken', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 5000, 8000, pilot(1)]])
			await runUntil(4500)
			setTimeline([])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4000 createElement pilot:1@FULL1",
			]
		`)
		})

		test('element removed before it was prepared', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 5000, 8000, pilot(1)]])
			await runUntil(3500)
			setTimeline([])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`[]`)
		})

		test('take of another element just before a scheduled element', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 5000, 8000, pilot(1)]])
			await runUntil(4500)
			setTimeline([
				['viz0', 4500, 8000, pilot(2)],
				['viz1', 4500, 8000, internal('strap')],
			])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4000 createElement pilot:1@FULL1",
			  "4505 createElement pilot:2@FULL1",
			  "4505 createElement UUID1/strap "strap" []",
			  "4505 take UUID1/strap",
			  "4505 take pilot:2@FULL1",
			  "8000 out UUID1/strap",
			  "8000 out pilot:2@FULL1",
			]
		`)
		})

		test('scheduled element is moved while prepared', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 5000, 8000, pilot(1)]])
			await runUntil(4500)
			setTimeline([['viz0', 6000, 8000, pilot(1)]])
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4000 createElement pilot:1@FULL1",
			  "6000 take pilot:1@FULL1",
			  "8000 out pilot:1@FULL1",
			]
		`)
		})

		test('unrelated timeline updates do not repeat anything', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			const timeline: Parameters<typeof setTimeline>[0] = [
				['viz0', 1000, 8000, pilot(1)],
				['viz1', 3000, 8000, internal('strap')],
			]
			for (let t = 0; t < 6000; t += 300) {
				setTimeline(timeline)
				await runUntil(t)
			}
			await runUntil(9000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "50 createElement pilot:1@FULL1",
			  "1000 take pilot:1@FULL1",
			  "2000 createElement UUID1/strap "strap" []",
			  "3000 take UUID1/strap",
			  "3005 take UUID1/strap",
			  "8000 out UUID1/strap",
			  "8000 out pilot:1@FULL1",
			]
		`)
		})
	})

	describe('slow or failing MSE', () => {
		test('slow to create an element which starts now', async () => {
			const { setTimeline, runUntil, takeSent, commandErrors } = await setup()
			simulateLatency({ createElement: 300 })
			setTimeline([
				['viz0', 0, 3000, pilot(1)],
				['viz1', 0, 3000, internal('strap')],
			])
			await runUntil(4000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "5 createElement pilot:1@FULL1",
			  "5 createElement UUID1/strap "strap" []",
			  "305 take UUID1/strap",
			  "305 take pilot:1@FULL1",
			  "3000 out UUID1/strap",
			  "3000 out pilot:1@FULL1",
			]
		`)
			expect(commandErrors).toEqual([])
		})

		test('slow take delays later commands on the same layer only', async () => {
			const { setTimeline, runUntil, takeSent } = await setup()
			simulateLatency({ take: 800 })
			setTimeline([
				['viz0', 2000, 2300, pilot(1)],
				['viz0', 2300, 5000, pilot(2)],
				['viz1', 2300, 2500, internal('strap')],
				['viz_control', 2400, 5000, internal('other')],
			])
			await runUntil(6000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "1000 createElement pilot:1@FULL1",
			  "2000 take pilot:1@FULL1",
			  "2050 createElement UUID1/strap "strap" []",
			  "2300 take UUID1/strap",
			  "2350 createElement UUID1/other "other" []",
			  "2400 take UUID1/other",
			  "2800 createElement pilot:2@FULL1",
			  "2800 take pilot:2@FULL1",
			  "3100 out UUID1/strap",
			  "5000 out UUID1/other",
			  "5000 out pilot:2@FULL1",
			]
		`)
		})

		test('failing take is reported, and does not block the layer', async () => {
			const { setTimeline, runUntil, takeSent, commandErrors, errors } = await setup()
			vConnection.setMockBeforeRundownCall(async (call) => {
				if (call.method === 'take' && call.args[0].vcpid === 1) throw new Error('Mock failure')
			})
			setTimeline([
				['viz0', 2000, 3000, pilot(1)],
				['viz0', 3000, 5000, pilot(2)],
			])
			await runUntil(6000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "1000 createElement pilot:1@FULL1",
			  "2000 take pilot:1@FULL1",
			  "2050 createElement pilot:2@FULL1",
			  "3000 take pilot:2@FULL1",
			  "5000 out pilot:2@FULL1",
			]
		`)
			expect(commandErrors).toMatchInlineSnapshot(`
			[
			  "take_viz0_2000: Mock failure",
			]
		`)
			expect(errors).toEqual([])
		})

		test('failing to create an element', async () => {
			const { setTimeline, runUntil, takeSent, commandErrors, errors } = await setup()
			vConnection.setMockBeforeRundownCall(async (call) => {
				if (call.method === 'createElement' && call.args[0].vcpid === 1) throw new Error('Mock failure')
			})
			setTimeline([
				['viz0', 2000, 3000, pilot(1)],
				['viz0', 3000, 5000, pilot(2)],
			])
			await runUntil(6000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "1000 createElement pilot:1@FULL1",
			  "2000 createElement pilot:1@FULL1",
			  "2050 createElement pilot:2@FULL1",
			  "3000 take pilot:2@FULL1",
			  "5000 out pilot:2@FULL1",
			]
		`)
			expect(commandErrors).toMatchInlineSnapshot(`
			[
			  "prepare_viz0_2000: Mock failure",
			  "take_viz0_2000: Mock failure",
			]
		`)
			expect(errors).toEqual([])
		})

		test('MSE is unreachable at startup', async () => {
			let reachable = false
			vConnection.setMockBeforePing(async () => {
				if (!reachable) throw new Error('Mock unreachable')
			})
			const { setTimeline, runUntil, takeSent, commandErrors, statuses } = await setup()
			setTimeline([
				['viz0', 1000, 30000, pilot(1)],
				['viz1', 12000, 30000, internal('strap')],
			])
			await runUntil(5000)
			expect(takeSent()).toEqual([])

			reachable = true
			await runUntil(13000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "7405 createElement pilot:1@FULL1",
			  "7405 take pilot:1@FULL1",
			  "11000 createElement UUID1/strap "strap" []",
			  "12000 take UUID1/strap",
			]
		`)
			expect(commandErrors).toEqual([])
			expect(statuses).toMatchInlineSnapshot(`
			[
			  "1",
			]
		`)
		})
	})

	describe('actions', () => {
		test('activate with clearAll sends the state again', async () => {
			const { device, setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 1000, 20000, pilot(1)],
				['viz1', 5000, 20000, internal('strap')],
			])
			await runUntil(4500)
			takeSent()
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0', clearAll: true })
			await runUntil(15000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4500 purgeExternalElements []",
			  "4500 activate",
			  "4905 createElement pilot:1@FULL1",
			  "4905 createElement UUID1/strap "strap" []",
			  "5000 take UUID1/strap",
			  "5000 take pilot:1@FULL1",
			  "5500 initializeShow "UUID1"",
			  "7500 activate",
			  "8500 initializeShow "UUID1"",
			]
		`)
		})

		test('vizReset sends the state again', async () => {
			const { device, setTimeline, runUntil, takeSent } = await setup()
			setTimeline([
				['viz0', 1000, 20000, pilot(1)],
				['viz1', 5000, 20000, internal('strap')],
			])
			await runUntil(4500)
			takeSent()
			await device.executeAction(VizMSEActions.VizReset, { activeRundownPlaylistId: 'p0' })
			await runUntil(15000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4500 purgeExternalElements []",
			  "4500 purgeExternalElements []",
			  "4500 activate",
			  "4505 createElement pilot:1@FULL1",
			  "4505 take pilot:1@FULL1",
			  "4550 createElement UUID1/strap "strap" []",
			  "5000 take UUID1/strap",
			  "5500 initializeShow "UUID1"",
			  "7500 activate",
			  "8500 initializeShow "UUID1"",
			]
		`)
		})

		test('activate without clearAll does not disturb what is on air', async () => {
			const { device, setTimeline, runUntil, takeSent } = await setup()
			setTimeline([['viz0', 1000, 20000, pilot(1)]])
			await runUntil(4500)
			takeSent()
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0' })
			await runUntil(15000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "4500 purgeExternalElements []",
			  "4500 activate",
			  "7500 activate",
			]
		`)
		})

		test('activating another playlist with clearAll clears the engines', async () => {
			const { device, mockEngines, runUntil } = await setup({ clearAllCommands: ['RENDERER SET_OBJECT '] })
			const sentToEngines = mockEngines(['FULL1'])

			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0', clearAll: true })
			await runUntil(5000)
			expect(sentToEngines).toEqual(['0 FULL1.host:6100 "RENDERER SET_OBJECT "'])

			// Not when it is already active
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0', clearAll: true })
			await runUntil(10000)
			expect(sentToEngines).toHaveLength(1)

			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p1', clearAll: true })
			await runUntil(15000)
			expect(sentToEngines).toEqual([
				'0 FULL1.host:6100 "RENDERER SET_OBJECT "',
				'10000 FULL1.host:6100 "RENDERER SET_OBJECT "',
			])
		})

		test('only the elements of the active playlist are preloaded, with onlyPreloadActivePlaylist', async () => {
			const { device, runUntil, takeSent } = await setup({ preloadAllElements: true, onlyPreloadActivePlaylist: true })
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p1' })
			await runUntil(5000)
			takeSent()

			await device.handleExpectedPlayoutItems([
				{ vcpid: 1, channel: 'FULL1', rundownId: 'r0', playlistId: 'p0' },
				{ vcpid: 2, channel: 'FULL1', rundownId: 'r1', playlistId: 'p1' },
			])
			await runUntil(6000)
			expect(takeSent().filter((sent) => sent.includes('createElement'))).toEqual(['5000 createElement pilot:2@FULL1'])
		})
	})

	describe('other actions', () => {
		test('clear all engines', async () => {
			const { device, mockEngines, runUntil, takeSent } = await setup({
				clearAllCommands: ['RENDERER*FRONT_LAYER SET_OBJECT ', 'RENDERER SET_OBJECT '],
			})
			const sentToEngines = mockEngines(['FULL1', 'OVL1'])
			await device.executeAction(VizMSEActions.ClearAllEngines, {})
			await runUntil(1000)
			expect(sentToEngines).toMatchInlineSnapshot(`
			[
			  "0 FULL1.host:6100 "RENDERER*FRONT_LAYER SET_OBJECT "",
			  "0 FULL1.host:6100 "RENDERER SET_OBJECT "",
			  "0 OVL1.host:6100 "RENDERER*FRONT_LAYER SET_OBJECT "",
			  "0 OVL1.host:6100 "RENDERER SET_OBJECT "",
			]
		`)
			expect(takeSent()).toEqual([])
		})

		test('purge rundown', async () => {
			const { device, runUntil, takeSent } = await setup()
			await device.executeAction(VizMSEActions.PurgeRundown, {})
			await runUntil(1000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "0 purgeExternalElements []",
			]
		`)
		})

		test.each([false, true])('stand down, with dontDeactivateOnStandDown: %s', async (dontDeactivateOnStandDown) => {
			const { device, runUntil, takeSent } = await setup({ dontDeactivateOnStandDown })
			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0' })
			await runUntil(5000)
			takeSent()

			await device.executeAction(VizMSEActions.StandDown, {})
			await runUntil(10000)
			expect(takeSent()).toEqual(dontDeactivateOnStandDown ? [] : ['5000 deactivate'])
		})
	})

	describe('expected playout items', () => {
		const items: ExpectedPlayoutItem[] = [
			{ vcpid: 1, channel: 'FULL1', rundownId: 'r0', playlistId: 'p0' },
			{ templateName: 'strap', showName: SHOW, rundownId: 'r0', playlistId: 'p0' },
		]

		test('are supported', async () => {
			await setup()
			expect(conductor?.connectionManager.getConnection('myViz')?.details.supportsExpectedPlayoutItems).toBe(true)
		})

		test('are preloaded once activated, and reported as media objects', async () => {
			const { device, runUntil, takeSent, mediaObjects, errors } = await setup({
				preloadAllElements: true,
				autoLoadInternalElements: true,
			})
			await device.handleExpectedPlayoutItems(items)
			await runUntil(500)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "0 createElement pilot:1@FULL1",
			  "0 createElement UUID1/strap "strap" []",
			]
		`)

			await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0' })
			await runUntil(20000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "500 purgeExternalElements []",
			  "500 createElement pilot:1@FULL1",
			  "500 createElement UUID1/strap "strap" []",
			  "500 activate",
			  "1500 initialize pilot:1@FULL1",
			  "1500 initializeShow "UUID1"",
			  "3500 activate",
			  "4500 initializeShow "UUID1"",
			]
		`)
			expect(mediaObjects).toMatchInlineSnapshot(`
			[
			  "myViz clear",
			  "myViz pilot_1_FULL1 PILOT_1",
			]
		`)

			// Elements are deleted some time after they are no longer expected
			await device.handleExpectedPlayoutItems([items[0]])
			await runUntil(45000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "40000 deleteElement UUID1/strap",
			]
		`)
			expect(errors).toEqual([])
		})

		test('initialize their show when they arrive while an initialize shows object is active', async () => {
			const { device, setTimeline, runUntil, takeSent } = await setup({ preloadAllElements: true })
			setTimeline([
				[
					'viz_control',
					1000,
					5000,
					{
						deviceType: DeviceType.VIZMSE,
						type: TimelineContentTypeVizMSE.INITIALIZE_SHOWS,
						showNames: [SHOW, SHOW_2],
					},
				],
			])
			await runUntil(2000)
			takeSent()

			await device.handleExpectedPlayoutItems([
				{ templateName: 'strap', showName: SHOW_2, rundownId: 'r0', playlistId: 'p0' },
				{ templateName: 'bug', showName: SHOW_2, rundownId: 'r0', playlistId: 'p0' },
				{ templateName: 'other', showName: MOCK_SHOWS[2].name, rundownId: 'r0', playlistId: 'p0' },
			])
			await runUntil(10000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 createElement UUID2/strap "strap" []",
			  "2000 createElement UUID2/bug "bug" []",
			  "2000 createElement UUID3/other "other" []",
			]
		`)
		})

		test('are used by the timeline without being created again', async () => {
			const { device, setTimeline, runUntil, takeSent } = await setup({ preloadAllElements: true })
			await device.handleExpectedPlayoutItems(items)
			await runUntil(500)
			takeSent()

			setTimeline([
				['viz0', 2000, 4000, pilot(1)],
				['viz1', 2000, 4000, internal('strap')],
			])
			await runUntil(5000)
			expect(takeSent()).toMatchInlineSnapshot(`
			[
			  "2000 take UUID1/strap",
			  "2000 take pilot:1@FULL1",
			  "4000 out UUID1/strap",
			  "4000 out pilot:1@FULL1",
			]
		`)
		})
	})
})
