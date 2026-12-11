import type { XcRequest, XcResponse } from '../protocol/index.js'
import type { CanonPtzCapabilities } from './capabilities.js'

/** A single XC command: serialises itself into a request and reads its typed result */
export interface Command<TRes> {
	/**
	 * Checks the command against the camera's capabilities. Throws if it is invalid.
	 * Commands without values to check leave this out.
	 */
	validate?(capabilities: CanonPtzCapabilities): Command<TRes>
	serialize(): XcRequest
	deserializeResponse(response: XcResponse): TRes
}
