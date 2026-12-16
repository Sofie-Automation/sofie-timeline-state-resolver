import {
	DeviceOptionsAbstract,
	TimelineContentEmpty,
	TSRTimeline,
	TSRTimelineObj,
	DeviceType as Types_DeviceType,
} from 'timeline-state-resolver-types'
import { describe, expect, test } from 'vitest'

// These imports are pointed to what external libraries will import
// eslint-disable-next-line n/no-missing-import
import { CasparCGDevice, Conductor, DeviceType } from '../../dist/index.js'

describe('Usage of library', () => {
	// These tests test that the library can be imported and used by the library consumers.

	// Note that the commands 'yarn build' and 'yarn types-build' must have been run for these tests to pass

	test('main library', () => {
		expect(CasparCGDevice).toBeTruthy()
		expect(Conductor).toBeTruthy()

		// Expect this type to exist:
		const options: DeviceOptionsAbstract = {
			type: DeviceType.ABSTRACT,
			options: {},
		}
		expect(options.type).toEqual('ABSTRACT')
	})
	test('types', () => {
		expect(Types_DeviceType.ATEM).toEqual('ATEM')

		expect(Types_DeviceType).toEqual(DeviceType)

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
