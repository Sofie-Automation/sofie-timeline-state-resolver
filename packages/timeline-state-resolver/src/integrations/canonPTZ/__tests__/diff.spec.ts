import { TimelineContentTypeCanonPtz } from 'timeline-state-resolver-types'
import { diffStates, type CanonPtzCommandWithContext } from '../diff.js'
import type { CanonPtzState } from '../state.js'

function withPreset(value: number, timelineObjId = `preset_${value}`): CanonPtzState {
	return { preset: { value, timelineObjId } }
}

function presetCommand(
	preset: number,
	context: string,
	timelineObjId = `preset_${preset}`
): CanonPtzCommandWithContext {
	return { command: { type: TimelineContentTypeCanonPtz.PRESET, preset }, context, timelineObjId }
}

describe('diffStates', () => {
	test('two empty states give no commands', () => {
		expect(diffStates({}, {})).toEqual([])
	})

	test('a new preset gives a recall command', () => {
		expect(diffStates({}, withPreset(5))).toEqual([presetCommand(5, 'preset differ (5, undefined)')])
	})

	test('a changed preset gives a recall command with the old and new value', () => {
		expect(diffStates(withPreset(3), withPreset(5))).toEqual([presetCommand(5, 'preset differ (5, 3)')])
	})

	test('an unchanged preset gives no commands', () => {
		expect(diffStates(withPreset(5), withPreset(5))).toEqual([])
	})

	test('only the value is compared: the same preset from another timeline object is not re-sent', () => {
		expect(diffStates(withPreset(5, 'objA'), withPreset(5, 'objB'))).toEqual([])
	})

	test('a removed preset gives no commands: the camera stays where it is', () => {
		expect(diffStates(withPreset(5), {})).toEqual([])
	})
})
