import { DeviceType } from 'timeline-state-resolver'

import { TSRInput } from '../src/index.js'

export const input: TSRInput = {
	devices: {
		caspar0: {
			type: DeviceType.CASPARCG,
			options: {
				host: '127.0.0.1',
				port: 5250,
			},
		},
	},
}
