/** Reading XC response bodies and their values */
import type { XcResponse } from './types.js'

/**
 * Parses an XC response body. Lines take one of three forms:
 *   name:=value  info item, or an item changed by a control request
 *   name==value  item not changed by a control request
 *   name=value   timestamp / control echo
 */
export function parseXcResponse(body: string): XcResponse {
	const result: XcResponse = {}
	for (const line of body.split(/\r?\n/)) {
		const match = /^([^:=]+?)(:=|==|=)(.*)$/.exec(line.trim())
		if (match) result[match[1].trim()] = match[3]
	}
	return result
}

/** Parses an integer, returning `undefined` for missing or non-numeric values */
export function toInt(value: string | undefined): number | undefined {
	if (value === undefined || value === '') return undefined
	const n = Number.parseInt(value, 10)
	return Number.isNaN(n) ? undefined : n
}
