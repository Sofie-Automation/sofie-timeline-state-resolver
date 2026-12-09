/** Building XC requests and encoding them for the transport */
import type { XcParams, XcRequest } from './types.js'

/** Builds an info.cgi request for the given items */
export function info(items: string[]): XcRequest {
	return { endpoint: 'info.cgi', params: { item: items.join(',') } }
}

/** Builds a control.cgi request */
export function control(params: XcParams): XcRequest {
	return { endpoint: 'control.cgi', params }
}

/** Encodes request parameters as a query string. `undefined` values are left out. */
export function encodeParams(params: XcParams): string {
	return Object.entries<XcParams[string]>(params)
		.filter(([, value]) => value !== undefined)
		.map(([key, value]) => `${encodeURIComponent(key)}=${encodeValue(String(value))}`)
		.join('&')
}

/** URL-encodes a value but keeps "," readable (item lists use it) */
function encodeValue(value: string): string {
	return encodeURIComponent(value).replace(/%2C/gi, ',')
}
