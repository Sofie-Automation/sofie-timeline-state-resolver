import { TimelineContentTypeVizMSE } from 'timeline-state-resolver-types'
import { isDifferentElement } from './diffState.js'
import { VizMSECommandPrepare, VizMSECommandType, VizMSEState, VizMSEStateLayer } from './types.js'
import { VizMSEManager } from './vizMSEManager.js'

/** The ideal time to prepare elements before going on air */
const IDEAL_PREPARE_TIME = 1000
/** Minimum time to wait after the previous state, before preparing elements */
const PREPARE_TIME_WAIT = 50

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
