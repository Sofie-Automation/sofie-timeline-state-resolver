import {
	DeviceType,
	TimelineContentTypeCasparCg,
	TimelineContentCCGMedia,
	TimelineContentTypeCanonPtz,
	TSRTimelineObj,
	TimelineContentCanonPtzPreset,
} from 'timeline-state-resolver'
import { TSRInput } from '../src/index.js'
import { literal } from 'timeline-state-resolver/dist/lib'

export const input: TSRInput = {
	timeline: [
		literal<TSRTimelineObj<TimelineContentCCGMedia>>({
			id: 'video0',
			enable: {
				start: Date.now(),
				duration: 20 * 1000,
			},
			layer: 'casparLayer0',
			content: {
				deviceType: DeviceType.CASPARCG,
				type: TimelineContentTypeCasparCg.MEDIA,
				file: 'amb',
				mixer: {
					rotation: 0,
					anchor: {
						x: 0.5,
						y: 0.5,
					},
					fill: {
						x: 0.5,
						y: 0.5,
						xScale: 0.7,
						yScale: 1,
					},
				},

				$references: {
					'mixer.fill.xScale': {
						// Local path to overwrite
						datastoreKey: 'scale', // Reference key in datastore
						overwrite: false,
					},
					'mixer.fill.yScale': {
						// Local path to overwrite
						datastoreKey: 'scale', // Reference key in datastore
						overwrite: false,
					},
				},
			},
			/*
			keyframes: [
				{
					id: 'kf0',
					enable: {
						start: 1000,
						duration: 5000,
					},
					content: {
						mixer: {
							rotation: 45,
							changeTransition: {
								duration: 5000,
								easing: Ease.LINEAR,
							},
						},
					},
				},
				{
					id: 'kf1',
					enable: {
						start: 1,
					},
					content: {
						mixer: {
							changeTransition: {
								duration: 5000,
								easing: Ease.LINEAR,
							},
						},
					},
				},
			],
			*/
		}),
		literal<TSRTimelineObj<TimelineContentCanonPtzPreset>>({
			id: 'cam1a',
			enable: {
				start: Date.now(),
				duration: 20 * 1000,
			},
			layer: 'canonPtz0',
			content: {
				deviceType: DeviceType.CANON_PTZ,
				type: TimelineContentTypeCanonPtz.PRESET,
				preset: 3,
			},
		}),
		literal<TSRTimelineObj<TimelineContentCanonPtzPreset>>({
			id: 'cam1b',
			enable: {
				start: Date.now() + 10 * 1000,
				duration: 20 * 1000,
			},
			layer: 'canonPtz0',
			content: {
				deviceType: DeviceType.CANON_PTZ,
				type: TimelineContentTypeCanonPtz.PRESET,
				preset: 2,
			},
		}),
		literal<TSRTimelineObj<TimelineContentCanonPtzPreset>>({
			id: 'cam2a',
			enable: {
				start: Date.now(),
				duration: 20 * 1000,
			},
			layer: 'canonPtz1',
			content: {
				deviceType: DeviceType.CANON_PTZ,
				type: TimelineContentTypeCanonPtz.PRESET,
				preset: 1,
			},
		}),
		literal<TSRTimelineObj<TimelineContentCanonPtzPreset>>({
			id: 'cam2b',
			enable: {
				start: Date.now() + 10 * 1000,
				duration: 20 * 1000,
			},
			layer: 'canonPtz1',
			content: {
				deviceType: DeviceType.CANON_PTZ,
				type: TimelineContentTypeCanonPtz.PRESET,
				preset: 2,
			},
		}),
	],
}
