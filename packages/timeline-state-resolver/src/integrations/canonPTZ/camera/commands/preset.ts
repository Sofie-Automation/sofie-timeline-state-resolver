import { control, type XcRequest } from '../protocol/index.js'
import type { CanonPtzCapabilities } from './capabilities.js'
import type { Command } from './command.js'

const PRESET_MIN = 1
/** Used when the camera does not report `p.count` */
const DEFAULT_PRESET_COUNT = 100 // Added as default as most Panansonic PTZ cameras support 100 presets

/** Validates a preset number against the number of presets the camera supports */
export function validatePresetNumber(preset: number, presetCount = DEFAULT_PRESET_COUNT): void {
	if (!Number.isInteger(preset) || preset < PRESET_MIN || preset > presetCount) {
		throw new RangeError(`Camera preset must be an integer between ${PRESET_MIN} and ${presetCount}, got ${preset}`)
	}
}

/** Recall a camera preset */
export class RecallPresetCommand implements Command<void> {
	/** @param presetNumber The preset to recall, between 1 and the camera's preset count (p.count) */
	constructor(private readonly presetNumber: number) {}

	validate(capabilities: CanonPtzCapabilities): this {
		validatePresetNumber(this.presetNumber, capabilities.presetCount)
		return this
	}

	serialize(): XcRequest {
		return control({ p: this.presetNumber })
	}

	deserializeResponse(): void {
		// This could be void for now. However, in the future could be used to analyse the state change after recalling a preset
	}
}
