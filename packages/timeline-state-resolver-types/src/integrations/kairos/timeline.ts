import type {
	DissolveMode,
	MediaClipRef,
	MediaImageRef,
	MediaRamRecRef,
	MediaSoundRef,
	MediaStillRef,
	RefPath,
	UpdateAuxObject,
	UpdateClipPlayerObject,
	UpdateEffectChromaKeyObject,
	UpdateEffectCropObject,
	UpdateEffectFilmLookObject,
	UpdateEffectGlowEffectObject,
	UpdateEffectLinearKeyObject,
	UpdateEffectLuminanceKeyObject,
	UpdateEffectLUTCorrectionObject,
	UpdateEffectMatrixCorrectionObject,
	UpdateEffectPCropObject,
	UpdateEffectPositionObject,
	UpdateEffectRGBCorrectionObject,
	UpdateEffectTemperatureCorrectionObject,
	UpdateEffectToneCurveCorrectionObject,
	UpdateEffectTransform2DObject,
	UpdateEffectVirtualPTZObject,
	UpdateEffectYUVCorrectionObject,
	UpdateImageStoreObject,
	UpdateSceneLayerObject,
	UpdateSceneObject,
	UpdateSceneSnapshotObject,
} from 'kairos-lib'

import { DeviceType } from '../../generated/index.js'

export enum TimelineContentTypeKairos {
	SCENE = 'scene',
	SCENE_LAYER = 'scene-layer',
	SCENE_LAYER_EFFECT = 'scene-layer-effect',

	// MVs? - no
	// gfx / painter - yes, to be implemented

	CLIP_PLAYER = 'clip-player',
	RAMREC_PLAYER = 'ramrec-player',
	IMAGE_STORE = 'image-store',
	SOUND_PLAYER = 'sound-player',

	AUX = 'aux',
	MACROS = 'macros',
}

/*
const DELETE_IT = 'delete-it-plz-actually-not-plz-just-do-it' as const
type PartialOrNull<T> = {
    [P in keyof T]?: T[P] | typeof DELETE_IT;
};
*/

export type TimelineContentKairosAny =
	| TimelineContentKairosScene
	| TimelineContentKairosSceneLayer
	| TimelineContentKairosSceneLayerEffect
	| TimelineContentKairosAux
	| TimelineContentKairosMacros
	| TimelineContentKairosClipPlayer
	| TimelineContentKairosRamRecPlayer
	| TimelineContentKairosImageStore
	| TimelineContentKairosSoundPlayer

export interface TimelineContentKairosScene {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.SCENE

	scene: Partial<UpdateSceneObject>

	recallSnapshots: {
		// The snapshotName MUST be based on the ref (it's not really used in TSR, but should be unique)
		[snapshotName: string]: TimelineContentKairosSceneSnapshotInfo
	}
}

export interface TimelineContentKairosSceneSnapshotInfo {
	/** Reference to the Snapshot */
	ref: RefPath
	/** When this is true, the Snapshot will be recalled */
	active: boolean

	properties: Partial<UpdateSceneSnapshotObject>
}

export interface TimelineContentKairosSceneLayer {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.SCENE_LAYER

	sceneLayer: Partial<
		Omit<UpdateSceneLayerObject, 'sourceA' | 'sourcePgm' | 'sourcePst'> & {
			sourceA: UpdateSceneLayerObject['sourceA'] | KairosTSRMappingRef
			sourcePgm: UpdateSceneLayerObject['sourcePgm'] | KairosTSRMappingRef
			sourcePst: UpdateSceneLayerObject['sourcePst'] | KairosTSRMappingRef
		}
	>
}
export interface TimelineContentKairosSceneLayerEffect {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.SCENE_LAYER_EFFECT

	effect: TimelineContentKairosSceneAnySceneLayerEffect
}

export type TimelineContentKairosSceneAnySceneLayerEffect =
	| { type: 'crop'; values: Partial<UpdateEffectCropObject> }
	| { type: 'transform2D'; values: Partial<UpdateEffectTransform2DObject> }
	| { type: 'luminanceKey'; values: Partial<UpdateEffectLuminanceKeyObject> }
	| { type: 'chromaKey'; values: Partial<UpdateEffectChromaKeyObject> }
	| { type: 'yUVCorrection'; values: Partial<UpdateEffectYUVCorrectionObject> }
	| { type: 'rGBCorrection'; values: Partial<UpdateEffectRGBCorrectionObject> }
	| { type: 'lUTCorrection'; values: Partial<UpdateEffectLUTCorrectionObject> }
	| { type: 'virtualPTZ'; values: Partial<UpdateEffectVirtualPTZObject> }
	| { type: 'toneCurveCorrection'; values: Partial<UpdateEffectToneCurveCorrectionObject> }
	| { type: 'matrixCorrection'; values: Partial<UpdateEffectMatrixCorrectionObject> }
	| { type: 'temperatureCorrection'; values: Partial<UpdateEffectTemperatureCorrectionObject> }
	| { type: 'linearKey'; values: Partial<UpdateEffectLinearKeyObject> }
	| { type: 'position'; values: Partial<UpdateEffectPositionObject> }
	| { type: 'pCrop'; values: Partial<UpdateEffectPCropObject> }
	| { type: 'filmLook'; values: Partial<UpdateEffectFilmLookObject> }
	| { type: 'glowEffect'; values: Partial<UpdateEffectGlowEffectObject> }

export interface TimelineContentKairosAux {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.AUX

	aux: Partial<
		Omit<UpdateAuxObject, 'source'> & {
			source: UpdateAuxObject['source'] | KairosTSRMappingRef
		}
	>
}

export interface TimelineContentKairosMacros {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.MACROS

	macros: {
		// The macroName MUST be based on the ref (it's not really used in TSR, but should be unique)
		[macroName: string]: TimelineContentKairosMacroInfo
	}
}
export interface TimelineContentKairosMacroInfo {
	ref: RefPath
	active: KairosMacroActiveState
}
export enum KairosMacroActiveState {
	/** The Macro will be played */
	PLAYING = 'playing',
	/** The Macro will be stopped */
	STOPPED = 'stopped',
	/** No command will be sent */
	UNCHANGED = 'unchanged',
}

export interface TimelineContentKairosClipPlayer {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.CLIP_PLAYER

	clipPlayer: TimelineContentKairosPlayerState<MediaClipRef>
}
export interface TimelineContentKairosRamRecPlayer {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.RAMREC_PLAYER

	ramRecPlayer: TimelineContentKairosPlayerState<MediaRamRecRef>
}
export interface TimelineContentKairosImageStore {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.IMAGE_STORE

	imageStore: Partial<
		Pick<
			UpdateImageStoreObject,
			| 'colorOverwrite'
			| 'color'
			| 'removeSourceAlpha'
			| 'scaleMode'
			| 'resolution'
			| 'advancedResolutionControl'
			| 'resolutionX'
			| 'resolutionY'
		>
	> & {
		/**
		 * Reference to the file to be played
		 * @example "MEDIA.clips.amb&#46;mxf"
		 */
		clip: MediaStillRef | MediaImageRef | null

		/**
		 * If set, defines if the player should Clear (to black) when the still is stopped
		 * (ie the timeline object ends), or just leave it.
		 * Defaults to the clearPlayerOnStop property of the Mapping, or false
		 */
		clearPlayerOnStop?: boolean

		dissolve?: {
			enabled?: boolean

			duration: number
			mode: DissolveMode
		}
	}
}
export interface TimelineContentKairosSoundPlayer {
	deviceType: DeviceType.KAIROS
	type: TimelineContentTypeKairos.SOUND_PLAYER

	soundPlayer: TimelineContentKairosPlayerState<MediaSoundRef>
}

// Note: This is quite inspired from the CasparCG Media type:
export interface TimelineContentKairosPlayerState<TClip> extends Partial<
	Pick<UpdateClipPlayerObject, 'colorOverwrite' | 'color'>
> {
	// clip player / ramrec player

	/**
	 * Reference to the file to be played
	 * @example "MEDIA.clips.amb&#46;mxf"
	 */
	clip?: TClip

	/**
	 * Whether the media file should be looping or not.
	 * If this is true, the actual frame position is not guaranteed (ie seek is ignored).
	 */
	repeat?: boolean

	/**
	 * The point where the file starts playing [milliseconds from start of file]
	 * If undefined, this indicates that it doesn't matter where the file starts playing.
	 * To ensure that a file starts from the beginning, set seek to 0.
	 * */
	seek?: number

	/** When pausing, the unix-time the playout was paused. */
	// pauseTime?: number

	/** If the video is playing or is paused (defaults to true) */
	playing?: boolean

	/**
	 * If set, defines if the player should Clear (to black) when the clip is stopped,
	 * or just Pause.
	 * Defaults to the clearPlayerOnStop property of the Mapping, or false
	 */
	clearPlayerOnStop?: boolean

	// reverse?: boolean

	/** If true, the startTime won't be used to SEEK to the correct place in the media */
	// noStarttime?: boolean
}

/** A reference to a Layer Mapping. This will be resolved by TSR to a Kairos Ref upon playout. */
export interface KairosTSRMappingRef {
	realm: 'tsr-mapping'
	layer: string
}
