import { DeviceType, Mapping, MappingCasparCGType, SomeMappingCasparCG } from 'timeline-state-resolver'

import type { TSRInput } from '../src/index.js'

export const input: TSRInput = {
	mappings: {
		casparLayer0: {
			device: DeviceType.CASPARCG,
			deviceId: 'caspar0',
			options: {
				mappingType: MappingCasparCGType.Layer,
				channel: 1,
				layer: 10,
			},
		} satisfies Mapping<SomeMappingCasparCG>,
	},
}
