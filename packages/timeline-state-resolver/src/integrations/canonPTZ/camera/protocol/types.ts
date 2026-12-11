/** Canon XC control protocol (BPE-7216-011): request and response types */

/** Parsed XC response body: item name -> raw string value */
export type XcResponse = Record<string, string>

/** Query parameters. `undefined` values are left out of the request. */
export type XcParams = Record<string, string | number | undefined>

export type XcEndpoint = 'info.cgi' | 'control.cgi'

export interface XcRequest {
	endpoint: XcEndpoint
	params: XcParams
}
