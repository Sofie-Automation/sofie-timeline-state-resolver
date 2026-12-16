import { TimelineContentTypeVizMSE } from 'timeline-state-resolver-types'
import { VizMSEElementPreparer } from '../elementPreparer.js'
import type { VizMSECommandPrepare, VizMSEState, VizMSEStateLayerPilot } from '../types.js'

describe('VizMSEElementPreparer', () => {
	const START_TIME = 10000

	beforeEach(() => {
		jest.useFakeTimers({ now: START_TIME })
	})
	afterEach(() => {
		jest.useRealTimers()
	})

	function setup() {
		const prepared: string[] = []
		const preparer = new VizMSEElementPreparer(Date.now, (command: VizMSECommandPrepare) => {
			prepared.push(`${Date.now() - START_TIME} ${command.timelineObjId}`)
		})
		return {
			preparer,
			/** The elements which have been prepared, with times relative to the start */
			prepared,
			runUntil: (time: number) => jest.advanceTimersByTime(START_TIME + time - Date.now()),
		}
	}

	/** A state at a time relative to the start, with a pilot element on each of the layers */
	function state(time: number, layers: Record<string, number>, props?: Partial<VizMSEStateLayerPilot>): VizMSEState {
		return {
			time: START_TIME + time,
			layer: Object.fromEntries(
				Object.entries<number>(layers).map(([layer, templateVcpId]): [string, VizMSEStateLayerPilot] => [
					layer,
					{
						timelineObjId: `${layer}:${templateVcpId}`,
						contentType: TimelineContentTypeVizMSE.ELEMENT_PILOT,
						templateVcpId,
						channelName: undefined,
						...props,
					},
				])
			),
		}
	}

	test('prepares a second ahead of time', () => {
		const { preparer, prepared, runUntil } = setup()
		preparer.handleState(state(0, {}))
		preparer.handleState(state(5000, { a: 1, b: 2 }))
		runUntil(10000)
		expect(prepared).toEqual(['4000 a:1', '4000 b:2'])
	})

	test('prepares immediately when there is less than a second', () => {
		const { preparer, prepared } = setup()
		preparer.handleState(state(-5000, {}))
		preparer.handleState(state(500, { a: 1 }))
		expect(prepared).toEqual(['0 a:1'])
	})

	test('prepares immediately when it is already late', () => {
		const { preparer, prepared } = setup()
		preparer.handleState(state(-500, { a: 1 }))
		expect(prepared).toEqual(['0 a:1'])
	})

	test('waits until shortly after the previous state', () => {
		const { preparer, prepared, runUntil } = setup()
		preparer.handleState(state(2000, { a: 1 }))
		preparer.handleState(state(2500, { a: 2 }))
		runUntil(5000)
		expect(prepared).toEqual(['1000 a:1', '2050 a:2'])
	})

	test('prepares before the state, when that is very shortly after the previous state', () => {
		const { preparer, prepared, runUntil } = setup()
		preparer.handleState(state(2000, { a: 1 }))
		preparer.handleState(state(2020, { a: 2 }))
		runUntil(5000)
		expect(prepared).toEqual(['1000 a:1', '2010 a:2'])
	})

	test('only prepares elements which are new', () => {
		const { preparer, prepared, runUntil } = setup()
		preparer.handleState(state(0, { a: 1 }))
		preparer.handleState(state(2000, { a: 1, b: 2 }))
		preparer.handleState(state(4000, { a: 1, b: 2 }, { continueStep: 1 }))
		runUntil(5000)
		expect(prepared).toEqual(['0 a:1', '1000 b:2'])
	})

	test('prepares lookahead elements last', () => {
		const { preparer, prepared } = setup()
		const newState = state(0, { a: 1, b: 2 })
		newState.layer.a.lookahead = true
		preparer.handleState(newState)
		expect(prepared).toEqual(['0 b:2', '0 a:1'])
	})

	test('a new state replaces later states', () => {
		const { preparer, prepared, runUntil } = setup()
		preparer.handleState(state(0, {}))
		preparer.handleState(state(5000, { a: 1 }))
		preparer.handleState(state(6000, { a: 2 }))
		runUntil(1000)
		preparer.handleState(state(5000, { a: 3 }))
		runUntil(10000)
		expect(prepared).toEqual(['4000 a:3'])
	})

	test('clear', () => {
		const { preparer, prepared, runUntil } = setup()
		preparer.handleState(state(0, { a: 1 }))
		preparer.handleState(state(5000, { a: 2 }))
		preparer.clear()
		runUntil(10000)
		expect(prepared).toEqual(['0 a:1'])

		// Everything is new again
		preparer.handleState(state(10000, { a: 1 }))
		expect(prepared).toEqual(['0 a:1', '10000 a:1'])
	})
})
