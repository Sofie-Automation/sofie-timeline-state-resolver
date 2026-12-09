import type { Mapping, SomeMappingCasparCG, SomeMappingCanonPTZ } from 'timeline-state-resolver'
import { DeviceType, MappingCasparCGType, MappingCanonPTZType } from 'timeline-state-resolver'
import { literal } from 'timeline-state-resolver/dist/lib'
import type { TSRInput } from '../src/index.js'

export const input: TSRInput = {
	mappings: {
		casparLayer0: literal<Mapping<SomeMappingCasparCG>>({
			device: DeviceType.CASPARCG,
			deviceId: 'caspar0',
			options: {
				mappingType: MappingCasparCGType.Layer,
				channel: 1,
				layer: 10,
			},
		}),
		canonPtz0: literal<Mapping<SomeMappingCanonPTZ>>({
			device: DeviceType.CANON_PTZ,
			deviceId: 'canon0',
			options: {
				mappingType: MappingCanonPTZType.PresetMem,
			},
		}),
		canonPtz1: literal<Mapping<SomeMappingCanonPTZ>>({
			device: DeviceType.CANON_PTZ,
			deviceId: 'canon1',
			options: {
				mappingType: MappingCanonPTZType.PresetMem,
			},
		}),
	},
}
