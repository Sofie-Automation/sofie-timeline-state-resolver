import type { XcRequest, XcResponse } from '../protocol/index.js'
import type { CanonPtzCapabilities } from './capabilities.js'

/** A single XC command */
export interface Command<TRes> {
	/**
	 * Validate checks the command against the camera's capabilities. Throws if it is invalid.
	 */
	validate?(capabilities: CanonPtzCapabilities): Command<TRes>
	serialize(): XcRequest
	deserializeResponse(response: XcResponse): TRes
}
