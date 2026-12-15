import {
	interpolateTemplateString,
	CanonPTZStatusMessages,
	type CanonPTZStatusCode,
	type CanonPTZStatusContextMap,
	type CanonPTZStatusDetail,
} from 'timeline-state-resolver-types'

/**
 * Type-safe helper for creating Canon PTZ status details with proper context.
 */
export function createCanonPTZStatusDetail<T extends CanonPTZStatusCode>(
	code: T,
	context: CanonPTZStatusContextMap[T]
): CanonPTZStatusDetail<T> {
	return {
		code,
		context,
		message: interpolateTemplateString(CanonPTZStatusMessages[code] ?? code, context),
	}
}
