import * as _ from 'underscore'
import type { DeviceContextAPI, DeviceTimelineState } from 'timeline-state-resolver-api'
import {
	DeviceType,
	Mapping,
	Mappings,
	SomeMappingVizMSE,
	TimelineContentTypeVizMSE,
	TimelineContentVIZMSEAny,
	TimelineContentVIZMSEElementInternal,
	TimelineContentVIZMSEElementPilot,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'
import { literal } from '../../lib.js'
import type {
	VizMSEState,
	VizMSEStateLayer,
	VizMSEStateLayerCleanupShows,
	VizMSEStateLayerConcept,
	VizMSEStateLayerContinue,
	VizMSEStateLayerInitializeShows,
	VizMSEStateLayerInternal,
	VizMSEStateLayerLoadAllElements,
	VizMSEStateLayerPilot,
} from './types.js'

type Logger = Pick<DeviceContextAPI<any, any>['logger'], 'warning'>
type ResolveShowNameToId = (showName: string) => string | undefined

/**
 * Takes a timeline state and returns a VizMSE State that will work with the state lib.
 */
export function convertStateToVizMSE(
	timelineState: DeviceTimelineState<TSRTimelineContent>,
	mappings: Mappings,
	resolveShowNameToId: ResolveShowNameToId,
	logger: Logger
): VizMSEState {
	const state: VizMSEState = {
		time: timelineState.time,
		layer: {},
	}

	timelineState.objects.forEach((tlObj) => {
		let foundMapping = mappings[tlObj.layer] as Mapping<SomeMappingVizMSE> | undefined

		let isLookahead = false
		if (!foundMapping && tlObj.isLookahead && tlObj.lookaheadForLayer) {
			foundMapping = mappings[tlObj.lookaheadForLayer] as Mapping<SomeMappingVizMSE>
			isLookahead = true
		}
		if (foundMapping && foundMapping.device === DeviceType.VIZMSE) {
			if (tlObj.content) {
				const content = tlObj.content as TimelineContentVIZMSEAny

				switch (content.type) {
					case TimelineContentTypeVizMSE.LOAD_ALL_ELEMENTS:
						state.layer[tlObj.layer] = literal<VizMSEStateLayerLoadAllElements>({
							timelineObjId: tlObj.id,
							contentType: TimelineContentTypeVizMSE.LOAD_ALL_ELEMENTS,
						})
						break
					case TimelineContentTypeVizMSE.CLEAR_ALL_ELEMENTS: {
						// Special case: clear all graphics:
						const showId = resolveShowNameToId(content.showName)
						if (!showId) {
							logger.warning(
								`convertStateToVizMSE: Unable to find Show Id for Clear-All template and Show Name "${content.showName}"`
							)
							break
						}
						state.isClearAll = {
							timelineObjId: tlObj.id,
							showId,
							channelsToSendCommands: content.channelsToSendCommands,
						}
						break
					}
					case TimelineContentTypeVizMSE.CONTINUE:
						state.layer[tlObj.layer] = literal<VizMSEStateLayerContinue>({
							timelineObjId: tlObj.id,
							contentType: TimelineContentTypeVizMSE.CONTINUE,
							direction: content.direction,
							reference: content.reference,
						})
						break
					case TimelineContentTypeVizMSE.INITIALIZE_SHOWS:
						state.layer[tlObj.layer] = literal<VizMSEStateLayerInitializeShows>({
							timelineObjId: tlObj.id,
							contentType: TimelineContentTypeVizMSE.INITIALIZE_SHOWS,
							showIds: _.compact(content.showNames.map((showName) => resolveShowNameToId(showName))),
						})
						break
					case TimelineContentTypeVizMSE.CLEANUP_SHOWS:
						state.layer[tlObj.layer] = literal<VizMSEStateLayerCleanupShows>({
							timelineObjId: tlObj.id,
							contentType: TimelineContentTypeVizMSE.CLEANUP_SHOWS,
							showIds: _.compact(content.showNames.map((showName) => resolveShowNameToId(showName))),
						})
						break
					case TimelineContentTypeVizMSE.CONCEPT:
						state.layer[tlObj.layer] = literal<VizMSEStateLayerConcept>({
							timelineObjId: tlObj.id,
							contentType: TimelineContentTypeVizMSE.CONCEPT,
							concept: content.concept,
						})
						break
					default: {
						const stateLayer = contentToStateLayer(tlObj.id, content, resolveShowNameToId, logger)
						if (stateLayer) {
							if (isLookahead) stateLayer.lookahead = true

							state.layer[tlObj.layer] = stateLayer
						}
						break
					}
				}
			}
		}
	})

	if (state.isClearAll) {
		// clear rest of state:
		state.layer = {}
	}

	// Fix references:
	_.each(state.layer, (layer) => {
		if (layer.contentType === TimelineContentTypeVizMSE.CONTINUE) {
			const otherLayer = state.layer[layer.reference]
			if (otherLayer) {
				if (
					otherLayer.contentType === TimelineContentTypeVizMSE.ELEMENT_INTERNAL ||
					otherLayer.contentType === TimelineContentTypeVizMSE.ELEMENT_PILOT
				) {
					layer.referenceContent = otherLayer
				} else {
					// it's not possible to reference that kind of object
					logger.warning(
						`object "${layer.timelineObjId}" of contentType="${layer.contentType}", cannot reference object "${otherLayer.timelineObjId}" on layer "${layer.reference}" of contentType="${otherLayer.contentType}" `
					)
				}
			}
		}
	})

	return state
}

function contentToStateLayer(
	timelineObjId: string,
	content: TimelineContentVIZMSEElementInternal | TimelineContentVIZMSEElementPilot,
	resolveShowNameToId: ResolveShowNameToId,
	logger: Logger
): VizMSEStateLayer | undefined {
	if (content.type === TimelineContentTypeVizMSE.ELEMENT_INTERNAL) {
		const showId = resolveShowNameToId(content.showName)
		if (!showId) {
			logger.warning(
				`contentToStateLayer: Unable to find Show Id for template "${content.templateName}" and Show Name "${content.showName}"`
			)
			return undefined
		}
		const o: VizMSEStateLayerInternal = {
			timelineObjId: timelineObjId,
			contentType: TimelineContentTypeVizMSE.ELEMENT_INTERNAL,
			continueStep: content.continueStep,
			cue: content.cue,
			outTransition: content.outTransition,

			templateName: content.templateName,
			templateData: content.templateData,
			channelName: content.channelName,
			delayTakeAfterOutTransition: content.delayTakeAfterOutTransition,
			showId,
		}
		return o
	} else if (content.type === TimelineContentTypeVizMSE.ELEMENT_PILOT) {
		const o: VizMSEStateLayerPilot = {
			timelineObjId: timelineObjId,
			contentType: TimelineContentTypeVizMSE.ELEMENT_PILOT,
			continueStep: content.continueStep,
			cue: content.cue,
			outTransition: content.outTransition,

			templateVcpId: content.templateVcpId,
			channelName: content.channelName,
			delayTakeAfterOutTransition: content.delayTakeAfterOutTransition,
		}
		return o
	}
	return undefined
}
