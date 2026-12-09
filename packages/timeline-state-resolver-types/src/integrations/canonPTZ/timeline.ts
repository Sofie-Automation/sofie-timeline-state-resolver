import { DeviceType } from '../../generated/index.js'
import { DeviceStatusDetail } from '../../deviceStatusDetail.js'

/**
 * Status codes for Canon PTZ device issues.
 * These codes can be customized in blueprints via deviceStatusMessages.
 */
export const CanonPTZStatusCode = {
	NOT_CONNECTED: 'DEVICE_CANON_PTZ_NOT_CONNECTED',
} as const

export type CanonPTZStatusCode = (typeof CanonPTZStatusCode)[keyof typeof CanonPTZStatusCode]

/**
 * Context data for each Canon PTZ status.
 * These fields are available for message template interpolation.
 */
export interface CanonPTZStatusContextMap {
	[CanonPTZStatusCode.NOT_CONNECTED]: {
		deviceName: string
		host?: string
		port?: number
	}
}

export type CanonPTZStatusDetail<T extends CanonPTZStatusCode = CanonPTZStatusCode> = DeviceStatusDetail<
	T,
	CanonPTZStatusContextMap[T]
>

/**
 * Default status message templates for Canon PTZ devices.
 * Can be overridden in blueprints via deviceStatusMessages.
 */
export const CanonPTZStatusMessages: Record<CanonPTZStatusCode, string> = {
	[CanonPTZStatusCode.NOT_CONNECTED]: 'Not connected',
}

export enum TimelineContentTypeCanonPtz {
	PRESET = 'presetMem',
}

export type TimelineContentCanonPtzAny = TimelineContentCanonPtzPreset

export interface TimelineContentCanonPtz {
	deviceType: DeviceType.CANON_PTZ
	type: TimelineContentTypeCanonPtz
}

export interface TimelineContentCanonPtzPreset extends TimelineContentCanonPtz {
	type: TimelineContentTypeCanonPtz.PRESET
	preset: number
}
