import type { XcRequest, XcResponse } from './types.js'

/** Sends XC requests to a camera. Implemented over HTTP by `XcHttpTransport`, and by fakes in tests. */
export interface XcTransport {
	/** Executes the request and resolves with the parsed body. Rejects with `XcError` on failure. */
	send(request: XcRequest): Promise<XcResponse>
	dispose?(): void
}
