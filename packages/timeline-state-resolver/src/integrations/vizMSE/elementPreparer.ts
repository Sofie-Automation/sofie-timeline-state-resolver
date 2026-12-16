import { TimelineContentTypeVizMSE } from 'timeline-state-resolver-types'
import { isDifferentElement } from './diffState.js'
import { VizMSECommandPrepare, VizMSECommandType, VizMSEState, VizMSEStateLayer } from './types.js'
import { VizMSEManager } from './vizMSEManager.js'

/** The ideal time to prepare elements before going on air */
const IDEAL_PREPARE_TIME = 1000
/** Minimum time to wait after the previous state, before preparing elements */
const PREPARE_TIME_WAIT = 50

interface KnownState {
	state: VizMSEState
	/** The timer for preparing its elements, when that has not been done yet */
	prepareTimeout: NodeJS.Timeout | undefined
}

/**
 * Makes sure that elements are created in the MSE shortly before they are needed, so that they can be taken without delay.
 *
 * This is not done with `preliminary` commands, because the StateHandler considers a state to be the current one as soon
 * as its first preliminary command is sent. Any change to the timeline in the time between that and the take (such as the
 * element being removed, or something else being taken) would be ignored.
 * Creating an element does not affect what is on air, so it is fine to do this for a state which never gets executed.
 */
export class VizMSEElementPreparer {
	/** The current state and any upcoming ones, sorted by time */
	private _states: KnownState[] = []

	constructor(
		private readonly _getCurrentTime: () => number,
		private readonly _prepareElement: (command: VizMSECommandPrepare) => void
	) {}

	/** Handle a new state. As in the StateHandler, this replaces any known states from the same time or later */
	handleState(state: VizMSEState): void {
		const now = this._getCurrentTime()

		for (const replacedState of this._states.filter((s) => s.state.time >= state.time)) {
			clearTimeout(replacedState.prepareTimeout)
		}
		this._states = this._states.filter((s) => s.state.time < state.time)

		const previousState = this._states.at(-1)?.state

		// Make sure that this is done before the state gets executed
		const prepareTime = Math.min(getPrepareTime(previousState, state, now), state.time - 10)
		const commands = getPrepareCommands(previousState, state, prepareTime)
		const prepareElements = () => commands.forEach((command) => this._prepareElement(command))

		const newState: KnownState = { state, prepareTimeout: undefined }
		this._states.push(newState)

		if (prepareTime <= now) {
			prepareElements()
		} else if (commands.length > 0) {
			newState.prepareTimeout = setTimeout(prepareElements, prepareTime - now)
		}

		// Forget about past states, other than the current one
		while (this._states.length > 1 && this._states[1].state.time <= now) this._states.shift()
	}

	/** Forget about all states, and don't prepare anything which is pending */
	clear(): void {
		for (const state of this._states) {
			clearTimeout(state.prepareTimeout)
		}
		this._states = []
	}
}

/** The time when the elements of a state should be prepared */
export function getPrepareTime(oldState: VizMSEState | undefined, newState: VizMSEState, currentTime: number): number {
	let prepareTime = Math.min(
		newState.time,
		Math.max(
			newState.time - IDEAL_PREPARE_TIME,
			(oldState?.time ?? 0) + PREPARE_TIME_WAIT // earliest possible prepareTime
		)
	)
	if (prepareTime < currentTime) {
		// Only to not emit an unnecessary slowCommand event
		prepareTime = currentTime
	}
	if (newState.time < prepareTime) {
		prepareTime = newState.time - 10
	}
	return prepareTime
}

/** Generate the commands to create any elements which are new in a state, so that they can be taken without delay */
export function getPrepareCommands(
	oldState: VizMSEState | undefined,
	newState: VizMSEState,
	time: number
): VizMSECommandPrepare[] {
	const commands: VizMSECommandPrepare[] = []

	for (const [layerId, newLayer] of Object.entries<VizMSEStateLayer>(newState.layer)) {
		if (
			newLayer.contentType !== TimelineContentTypeVizMSE.ELEMENT_INTERNAL &&
			newLayer.contentType !== TimelineContentTypeVizMSE.ELEMENT_PILOT
		) {
			continue
		}

		const oldLayer: VizMSEStateLayer | undefined = oldState?.layer[layerId]
		if (oldLayer && !isDifferentElement(oldLayer, newLayer)) continue

		commands.push({
			type: VizMSECommandType.PREPARE_ELEMENT,
			time,
			timelineObjId: newLayer.timelineObjId,
			fromLookahead: newLayer.lookahead,
			layerId,
			content: VizMSEManager.getPlayoutItemContentFromLayer(newLayer),
		})
	}

	// Things which are about to be on air are more important than lookahead
	return commands.sort((a, b) => Number(a.fromLookahead ?? false) - Number(b.fromLookahead ?? false))
}
