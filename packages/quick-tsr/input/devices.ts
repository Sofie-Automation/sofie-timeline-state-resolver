import { TSRInput } from '../src/index.js'
import { DeviceType } from 'timeline-state-resolver'

export const input: TSRInput = {
	devices: {
		caspar0: {
			type: DeviceType.CASPARCG,
			options: {
				host: '127.0.0.1',
				port: 5250,
			},
		},
		canon0: {
			type: DeviceType.CANON_PTZ,
			options: {
				host: '127.0.0.1',
				port: 80,
			},
		},
		canon1: {
			type: DeviceType.CANON_PTZ,
			options: {
				host: '127.0.0.1',
				port: 80,
			},
		},
	},
}
