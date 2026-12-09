import { info, toInt, type XcRequest, type XcResponse } from '../protocol/index.js'
import type { Command } from './command.js'

/**
 * Model information used to validate outgoing commands.
 *
 * Only what the current commands need is read. When adding a command that needs camera limits
 * (e.g. pan/tilt/zoom/focus), add the field here and its item to `CapabilitiesQuery`.
 * Item names and value formats are in the XC protocol spec (Canon BPE-7216-011), info.cgi items, e.g.:
 *   c.1.pan.min / c.1.pan.max         pan range (also tilt, zoom, focus.value)
 *   c.1.pan.speed.min / .max          pan speed range (also tilt, zoom, focus)
 *   p.ptztime.min / .max              preset move time range
 *   p.ptzspeed.min / .max             preset move speed range
 * Parse numbers with `toInt`.
 */
export interface CanonPtzCapabilities {
	hardware?: string
	firmware?: string
	protocol?: string
	presetCount?: number
}

/** Model capabilities, read with a single info.cgi request. Add items to the same request rather than sending more. */
export class CapabilitiesQuery implements Command<CanonPtzCapabilities> {
	serialize(): XcRequest {
		return info(['s.hardware', 's.firmware', 's.protocol', 'p.count'])
	}

	deserializeResponse(response: XcResponse): CanonPtzCapabilities {
		return {
			hardware: response['s.hardware'],
			firmware: response['s.firmware'],
			protocol: response['s.protocol'],
			presetCount: toInt(response['p.count']),
		}
	}
}
