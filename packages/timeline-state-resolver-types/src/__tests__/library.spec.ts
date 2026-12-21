import { describe, expect, test } from 'vitest'

// These imports are pointed to what external libraries will import
import { TimelineContentEmpty, TSRTimeline, TSRTimelineObj, DeviceType as Types_DeviceType } from '../../src/index.js'

describe('Usage of library', () => {
	// These tests test that the library can be imported and used by the library consumers.

	// Note that the command 'yarn types-build' must have been run for these tests to pass
	test('types', () => {
		expect(Types_DeviceType.ATEM).toEqual('ATEM')

		// Expect these types to work:
		const obj: TSRTimelineObj<TimelineContentEmpty> = {
			id: 'myId',
			enable: {
				start: 0,
				duration: 42,
			},
			layer: 'myLayer',
			content: {
				deviceType: Types_DeviceType.ABSTRACT,
				type: 'empty',
			},
			classes: [],
		}
		const tl: TSRTimeline = [obj]
		expect(tl[0].content.deviceType).toEqual('ABSTRACT')
	})
})
