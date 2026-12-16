import { Commands as HyperdeckCommands } from 'hyperdeck-connection'
import { DeviceTimelineState } from 'timeline-state-resolver-api'
import {
	DeviceType,
	Mapping,
	MappingHyperdeckType,
	Mappings,
	SomeMappingHyperdeck,
	TimelineContentTypeHyperdeck,
	TransportStatus,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'

const DEFAULT_SPEED = 100 // 1x speed
const DEFAULT_LOOP = false
const DEFAULT_SINGLE_CLIP = true
const DEFAULT_CLIP_ID = null

export interface HyperdeckDeviceTransportState {
	status: TransportStatus
	speed: number
	singleClip: boolean
	loop: boolean
	clipId: number | null
	recordFilename?: string
}
export interface HyperdeckDeviceState {
	notify: HyperdeckCommands.NotifyCommandResponse
	transport: HyperdeckDeviceTransportState
	/** The timelineObject this state originates from */
	timelineObjId: string
	/**
	 * Set when nothing is asking for this transport state: there is no object on the timeline for it,
	 * or it was read from a device that we haven't sent any transport commands to yet.
	 */
	isUncontrolled?: boolean
}

export function getDefaultHyperdeckState(): HyperdeckDeviceState {
	const res: HyperdeckDeviceState = {
		notify: {
			// TODO - this notify block will want configuring per device or will the state lib always want it the same?
			remote: false,
			transport: false,
			slot: false,
			configuration: false,
			droppedFrames: false,
		},
		transport: {
			status: TransportStatus.STOPPED,
			speed: DEFAULT_SPEED,
			loop: DEFAULT_LOOP,
			singleClip: DEFAULT_SINGLE_CLIP,
			clipId: DEFAULT_CLIP_ID,
		},
		timelineObjId: '',
	}

	return res
}

export function convertTimelineStateToHyperdeckState(
	state: DeviceTimelineState<TSRTimelineContent>,
	mappings: Mappings
): HyperdeckDeviceState {
	// Convert the timeline state into something we can use easier:
	const deviceState = getDefaultHyperdeckState()
	let hasTransportObject = false

	for (const tlObject of state.objects) {
		const content = tlObject.content

		const mapping = mappings[tlObject.layer] as Mapping<SomeMappingHyperdeck> | undefined
		if (!mapping || content.deviceType !== DeviceType.HYPERDECK) continue

		if (
			mapping.options.mappingType === MappingHyperdeckType.Transport &&
			content.type === TimelineContentTypeHyperdeck.TRANSPORT
		) {
			hasTransportObject = true

			if (!deviceState.transport) {
				switch (content.status) {
					case TransportStatus.PREVIEW:
					case TransportStatus.STOPPED:
					case TransportStatus.FORWARD:
					case TransportStatus.REWIND:
					case TransportStatus.JOG:
					case TransportStatus.SHUTTLE:
						deviceState.transport = {
							status: content.status,
							speed: DEFAULT_SPEED,
							loop: DEFAULT_LOOP,
							singleClip: DEFAULT_SINGLE_CLIP,
							clipId: DEFAULT_CLIP_ID,
						}
						break
					case TransportStatus.PLAY:
						deviceState.transport = {
							status: content.status,
							speed: content.speed ?? DEFAULT_SPEED,
							loop: content.loop ?? DEFAULT_LOOP,
							singleClip: content.singleClip ?? DEFAULT_SINGLE_CLIP,
							clipId: content.clipId,
						}
						break
					case TransportStatus.RECORD:
						deviceState.transport = {
							status: content.status,
							speed: DEFAULT_SPEED,
							loop: DEFAULT_LOOP,
							singleClip: DEFAULT_SINGLE_CLIP,
							clipId: DEFAULT_CLIP_ID,
							recordFilename: content.recordFilename,
						}
						break
					default:
						// @ts-ignore never
						throw new Error(`Unsupported status "${content.status}"`)
				}
			}

			deviceState.transport.status = content.status
			if (content.status === TransportStatus.RECORD) {
				deviceState.transport.recordFilename = content.recordFilename
			} else if (content.status === TransportStatus.PLAY) {
				deviceState.transport.speed = content.speed ?? DEFAULT_SPEED
				deviceState.transport.loop = content.loop ?? DEFAULT_LOOP
				deviceState.transport.singleClip = content.singleClip ?? DEFAULT_SINGLE_CLIP
				deviceState.transport.clipId = content.clipId
			}
		}
	}

	if (!hasTransportObject) deviceState.isUncontrolled = true

	return deviceState
}
