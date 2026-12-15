import type {
	DeviceTimelineState,
	Mapping,
	Mappings,
	SomeMappingCanonPTZ,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'
import { DeviceType, MappingCanonPTZType, TimelineContentTypeCanonPtz } from 'timeline-state-resolver-types'

interface StateValue {
	value: number
	timelineObjId: string
}

export interface CanonPtzState {
	preset?: StateValue
}

export function convertStateToPtz(state: DeviceTimelineState<TSRTimelineContent>, mappings: Mappings): CanonPtzState {
	// convert the timeline state into something we can use
	const ptzState: CanonPtzState = getDefaultState()

	for (const tlObject of state.objects) {
		const mapping = mappings[tlObject.layer] as Mapping<SomeMappingCanonPTZ> | undefined
		const content = tlObject.content

		if (
			mapping?.device === DeviceType.CANON_PTZ &&
			content.deviceType === DeviceType.CANON_PTZ &&
			mapping.options.mappingType === MappingCanonPTZType.PresetMem &&
			content.type === TimelineContentTypeCanonPtz.PRESET
		) {
			ptzState.preset = { value: content.preset, timelineObjId: tlObject.id }
		}
	}

	return ptzState
}

export function getDefaultState(): CanonPtzState {
	return {}
}
