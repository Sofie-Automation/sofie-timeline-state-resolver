import {
	DeviceType,
	MappingCanonPTZType,
	MappingPanasonicPTZType,
	TimelineContentTypeCanonPtz,
	TimelineContentTypePanasonicPtz,
	type DeviceTimelineState,
	type DeviceTimelineStateObject,
	type Mappings,
	type TSRTimelineContent,
} from 'timeline-state-resolver-types'
import { convertStateToPtz, getDefaultState } from '../state.js'

function tlObject(layer: string, content: TSRTimelineContent, id = `${layer}_obj`): DeviceTimelineStateObject {
	return { id, layer, priority: 0, content, instance: { id: `@${id}`, start: 0, end: null, references: [] } }
}

function tlState(...objects: DeviceTimelineStateObject[]): DeviceTimelineState {
	return { time: 10, objects }
}

function canonPreset(preset: number): TSRTimelineContent {
	return { deviceType: DeviceType.CANON_PTZ, type: TimelineContentTypeCanonPtz.PRESET, preset }
}

const MAPPINGS: Mappings = {
	canon: { device: DeviceType.CANON_PTZ, deviceId: 'canon0', options: { mappingType: MappingCanonPTZType.PresetMem } },
	canon2: { device: DeviceType.CANON_PTZ, deviceId: 'canon0', options: { mappingType: MappingCanonPTZType.PresetMem } },
	panasonic: {
		device: DeviceType.PANASONIC_PTZ,
		deviceId: 'pana0',
		options: { mappingType: MappingPanasonicPTZType.PresetMem },
	},
}

describe('convertStateToPtz', () => {
	test('an empty timeline gives an empty state', () => {
		expect(convertStateToPtz(tlState(), MAPPINGS)).toEqual({})
	})

	test('a preset object on a Canon preset mapping sets the preset', () => {
		expect(convertStateToPtz(tlState(tlObject('canon', canonPreset(5))), MAPPINGS)).toEqual({
			preset: { value: 5, timelineObjId: 'canon_obj' },
		})
	})

	test('an object on a layer without a mapping is ignored', () => {
		expect(convertStateToPtz(tlState(tlObject('unmapped', canonPreset(5))), MAPPINGS)).toEqual({})
	})

	test('Canon content on a mapping of another device is ignored', () => {
		expect(convertStateToPtz(tlState(tlObject('panasonic', canonPreset(5))), MAPPINGS)).toEqual({})
	})

	test('content of another device on a Canon mapping is ignored', () => {
		const panasonicPreset: TSRTimelineContent = {
			deviceType: DeviceType.PANASONIC_PTZ,
			type: TimelineContentTypePanasonicPtz.PRESET,
			preset: 5,
		}
		expect(convertStateToPtz(tlState(tlObject('canon', panasonicPreset)), MAPPINGS)).toEqual({})
	})

	test('with two preset objects, the last one in the timeline state wins', () => {
		const state = tlState(tlObject('canon', canonPreset(3)), tlObject('canon2', canonPreset(7)))
		expect(convertStateToPtz(state, MAPPINGS)).toEqual({ preset: { value: 7, timelineObjId: 'canon2_obj' } })
	})
})

describe('getDefaultState', () => {
	test('is empty and a new object on every call', () => {
		const a = getDefaultState()
		expect(a).toEqual({})
		expect(getDefaultState()).not.toBe(a)
	})
})
