import type { CommandWithContext } from 'timeline-state-resolver-api'
import { TimelineContentTypeCanonPtz } from 'timeline-state-resolver-types'
import type { CanonPtzState } from './state.js'

/** The commands that can be sent to the camera. Add one for each new timeline content type. */
export type CanonPtzCommand = { type: TimelineContentTypeCanonPtz.PRESET; preset: number }

export type CanonPtzCommandWithContext = CommandWithContext<CanonPtzCommand, string>

/** Builds the command to send when a state field changes. Add one for each new state field. */
const STATE_COMMANDS = {
	preset: (preset) => ({ type: TimelineContentTypeCanonPtz.PRESET, preset }),
} satisfies Record<keyof CanonPtzState, (value: number) => CanonPtzCommand>

export function diffStates(oldState: CanonPtzState, newState: CanonPtzState): Array<CanonPtzCommandWithContext> {
	const commands: Array<CanonPtzCommandWithContext> = []

	for (const key of Object.keys(STATE_COMMANDS) as Array<keyof typeof STATE_COMMANDS>) {
		const newNode = newState[key]
		const oldValue = oldState[key]?.value
		if (!newNode || newNode.value === oldValue) continue

		commands.push({
			command: STATE_COMMANDS[key](newNode.value),
			context: `${key} differ (${newNode.value}, ${oldValue})`,
			timelineObjId: newNode.timelineObjId,
		})
	}

	return commands
}
