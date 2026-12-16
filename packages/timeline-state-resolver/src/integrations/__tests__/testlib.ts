import { DeviceContextAPI } from 'timeline-state-resolver-api'
import { mockDeep, MockProxy } from 'vitest-mock-extended'

/** A default context for devices used in unit tests */

export function getDeviceContext(): MockProxy<DeviceContextAPI<any, any, any>> {
	// only properties (functions) needing a specific default (return) value, incl. async ones need to be explicitly set in the first arg
	return mockDeep<DeviceContextAPI<any, any, any>>({
		deviceName: 'Test Device',
		getCurrentTime: () => Date.now(),
	})
}
