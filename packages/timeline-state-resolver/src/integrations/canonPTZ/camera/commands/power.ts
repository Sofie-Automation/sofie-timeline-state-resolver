import { info, type XcRequest, type XcResponse } from '../protocol/index.js'
import type { Command } from './command.js'

export enum PowerMode {
	Idle = 'idle',
	Standby = 'standby',
}

/** Queries the state of the camera. Anything other than "standby" is treated as idle. */
export class PowerModeQuery implements Command<PowerMode> {
	serialize(): XcRequest {
		return info(['f.standby'])
	}

	deserializeResponse(response: XcResponse): PowerMode {
		return response['f.standby'] === (PowerMode.Standby as string) ? PowerMode.Standby : PowerMode.Idle
	}
}
