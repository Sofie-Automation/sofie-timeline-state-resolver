import {
	DeviceType,
	Mappings,
	StatusCode,
	TimelineContentTypeVizMSE,
	TimelineContentVIZMSEAny,
	TSRTimelineObj,
	VizMSEActions,
	VizMSEOptions,
} from 'timeline-state-resolver-types'
import { Conductor } from '../../../conductor.js'
import { addConnections, waitUntil } from '../../../__tests__/lib.js'
import { FakeMSE, FakeVizEngine } from './fakeMSE.js'

// Nothing is mocked here. This uses real connections and the real v-connection library, with a fake MSE at the other end.
jest.unmock('ws')
jest.unmock('got')

jest.setTimeout(30000)

const MAPPINGS: Mappings = {
	viz0: { device: DeviceType.VIZMSE, deviceId: 'myViz', options: {} },
	viz1: { device: DeviceType.VIZMSE, deviceId: 'myViz', options: {} },
}

const STRAP: TimelineContentVIZMSEAny = {
	deviceType: DeviceType.VIZMSE,
	type: TimelineContentTypeVizMSE.ELEMENT_INTERNAL,
	templateName: 'strap',
	templateData: ['Åse & Co', '<Reporter>'],
	showName: 'news',
}
const PILOT: TimelineContentVIZMSEAny = {
	deviceType: DeviceType.VIZMSE,
	type: TimelineContentTypeVizMSE.ELEMENT_PILOT,
	templateVcpId: 1234,
	channelName: 'FULL1',
}

describe('vizMSE with a fake MSE', () => {
	const cleanup: Array<() => Promise<void>> = []
	afterEach(async () => {
		for (const cb of cleanup.splice(0).reverse()) await cb()
	})

	async function setup(options?: Partial<VizMSEOptions>) {
		const engine = new FakeVizEngine()
		await engine.start()
		cleanup.push(async () => engine.stop())

		const mse = new FakeMSE({
			profile: 'sofie',
			shows: { 'SOFIE/news': 'UUID-1' },
			templates: { strap: ['1_name', '2_title'] },
			engines: { FULL1: engine.port },
		})
		await mse.start()
		cleanup.push(async () => mse.stop())

		const conductor = new Conductor({ multiThreadedResolver: false })
		conductor.setTimelineAndMappings([], MAPPINGS)
		await conductor.init()

		const problems: string[] = []
		const mediaObjects: string[] = []
		const manager = conductor.connectionManager
		manager.on('connectionEvent:error', (_id, ...args) => problems.push(args.join(' ')))
		manager.on('connectionEvent:commandError', (_id, error) => problems.push(error.message))
		manager.on('connectionEvent:updateMediaObject', (_id, _collectionId, _docId, doc) =>
			mediaObjects.push(doc?.mediaId ?? 'removed')
		)

		await addConnections(manager, {
			myViz: {
				type: DeviceType.VIZMSE,
				options: {
					host: '127.0.0.1',
					restPort: mse.restPort,
					wsPort: mse.wsPort,
					profile: 'sofie',
					playlistID: 'my-playlist',
					showDirectoryPath: 'SOFIE',
					...options,
				},
			},
		})
		const device = manager.getConnection('myViz')!.device
		// Note: v-connection reconnects after it has been closed, so this doesn't check that the connection is gone
		cleanup.push(async () => conductor.destroy())

		const waitForStatus = async (statusCode: StatusCode) =>
			waitUntil(async () => expect((await device.getStatus()).statusCode).toBe(statusCode), 12000)
		await waitForStatus(StatusCode.GOOD)

		const setTimeline = (objects: Array<[layer: string, start: number, end: number, TimelineContentVIZMSEAny]>) => {
			const now = Date.now()
			conductor.setTimelineAndMappings(
				objects.map(([layer, start, end, content], i): TSRTimelineObj<any> => ({
					id: `obj${i}_${now}`,
					enable: { start: now + start, end: now + end },
					layer,
					content,
				}))
			)
		}

		return { mse, engine, device, setTimeline, problems, mediaObjects, waitForStatus }
	}

	test('elements are created, taken, continued and taken out', async () => {
		const { mse, setTimeline, problems } = await setup()

		setTimeline([
			['viz0', 500, 2200, STRAP],
			['viz1', 900, 1300, PILOT],
			['viz1', 1300, 1800, { ...PILOT, continueStep: 1 }],
		])
		await waitUntil(() => expect(mse.commands).toHaveLength(5), 5000)

		expect(mse.commands).toEqual([
			'take internal:strap',
			'take pilot:1234',
			'continue pilot:1234',
			'out pilot:1234',
			'out internal:strap',
		])

		expect(Array.from(mse.pilotElements.values())).toEqual([{ vcpid: '1234', channel: 'FULL1', loaded: false }])
		expect(mse.internalElements.size).toBe(1)
		const [[path, xml]] = mse.internalElements
		expect(path).toMatch(/^\/storage\/shows\/{UUID-1}\/elements\/sofieInt_strap_/)
		expect(xml).toContain('<entry name="1_name">Åse &amp; Co</entry>')
		expect(xml).toContain('<entry name="2_title">&lt;Reporter&gt;</entry>')

		expect(problems).toEqual([])
	})

	test('multiple pilot elements are kept apart', async () => {
		const { mse, setTimeline, problems } = await setup()

		setTimeline([
			['viz0', 300, 1500, PILOT],
			['viz1', 700, 1100, { ...PILOT, templateVcpId: 5678 } as TimelineContentVIZMSEAny],
		])
		await waitUntil(() => expect(mse.commands).toHaveLength(4), 5000)

		expect(mse.commands).toEqual(['take pilot:1234', 'take pilot:5678', 'out pilot:5678', 'out pilot:1234'])
		expect(problems).toEqual([])
	})

	test('expected elements are loaded when activating', async () => {
		const { mse, device, problems, mediaObjects } = await setup({
			preloadAllElements: true,
			autoLoadInternalElements: true,
		})

		await device.handleExpectedPlayoutItems([
			{ vcpid: 1234, channel: 'FULL1', rundownId: 'r0', playlistId: 'p0' },
			{ templateName: 'strap', templateData: ['a', 'b'], showName: 'news', rundownId: 'r0', playlistId: 'p0' },
		])
		await waitUntil(() => {
			expect(mse.pilotElements.size).toBe(1)
			expect(mse.internalElements.size).toBe(1)
		}, 5000)
		expect(mse.commands).toEqual([])

		await device.executeAction(VizMSEActions.Activate, { activeRundownPlaylistId: 'p0' })
		await waitUntil(() => expect(mediaObjects).toEqual(['PILOT_1234']), 10000)

		expect(mse.commands.slice(0, 3)).toEqual(['initialize playlist', 'initialize pilot:1234', 'initialize show:UUID-1'])
		expect(problems).toEqual([])
	})

	test('clearing the engines', async () => {
		const { engine, device, problems } = await setup({ clearAllCommands: ['RENDERER SET_OBJECT', 'OTHER COMMAND'] })

		await device.executeAction(VizMSEActions.ClearAllEngines, {})
		await waitUntil(() => expect(engine.commands).toEqual(['RENDERER SET_OBJECT', 'OTHER COMMAND']), 5000)
		expect(problems).toEqual([])
	})

	test('recovers after losing the connection to the MSE', async () => {
		const { mse, setTimeline, waitForStatus } = await setup()

		await mse.stop()
		await waitForStatus(StatusCode.BAD)

		await mse.start()
		await waitForStatus(StatusCode.GOOD)

		setTimeline([['viz0', 300, 600, PILOT]])
		await waitUntil(() => expect(mse.commands).toEqual(['take pilot:1234', 'out pilot:1234']), 5000)
	})
})
