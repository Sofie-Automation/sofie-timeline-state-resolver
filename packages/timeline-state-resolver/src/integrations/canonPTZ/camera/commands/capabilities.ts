import { info, toInt, type XcRequest, type XcResponse } from '../protocol/index.js'
import type { Command } from './command.js'

/** Model information that could be used to validate outgoing commands */
export interface CanonPtzCapabilities {
	hardware?: string
	firmware?: string
	protocol?: string
	presetCount?: number
}

/** Reads the model capabilities with a single info.cgi request */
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
