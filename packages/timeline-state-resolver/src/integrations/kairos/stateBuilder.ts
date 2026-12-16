import {
	AnySourceRef,
	AuxRef,
	MacroRef,
	MediaClipRef,
	MediaRamRecRef,
	MediaSoundRef,
	refAuxName,
	refClipPlayer,
	refImageStore,
	refMacro,
	refRamRecorder,
	refScene,
	refSceneLayer,
	refSceneLayerEffect,
	refSceneSnapshot,
	refToPath,
	SceneLayerRef,
	SceneSnapshotRef,
	UpdateAuxObject,
	UpdateSceneLayerObject,
	UpdateSceneObject,
	UpdateSceneSnapshotObject,
} from 'kairos-connection'
import { TimelineObjectInstance } from 'superfly-timeline'
import { DeviceTimelineState, DeviceTimelineStateObject } from 'timeline-state-resolver-api'
import {
	DeviceType,
	KairosMacroActiveState,
	KairosTSRMappingRef,
	Mapping,
	MappingKairosAux,
	MappingKairosClipPlayer,
	MappingKairosImageStore,
	MappingKairosRamRecPlayer,
	MappingKairosScene,
	MappingKairosSceneLayer,
	MappingKairosSceneLayerEffect,
	MappingKairosSoundPlayer,
	MappingKairosType,
	Mappings,
	SceneLayerEffectRef,
	SomeMappingKairos,
	TimelineContentKairosAux,
	TimelineContentKairosClipPlayer,
	TimelineContentKairosImageStore,
	TimelineContentKairosMacroInfo,
	TimelineContentKairosMacros,
	TimelineContentKairosPlayerState,
	TimelineContentKairosRamRecPlayer,
	TimelineContentKairosScene,
	TimelineContentKairosSceneAnySceneLayerEffect,
	TimelineContentKairosSceneLayer,
	TimelineContentKairosSceneLayerEffect,
	TimelineContentKairosSceneSnapshotInfo,
	TimelineContentKairosSoundPlayer,
	TimelineContentTypeKairos,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'
import type { SceneRef } from 'kairos-connection'

import { assertNever } from '../../lib.js'

export interface KairosDeviceState {
	stateTime: number
	scenes: Record<string, KairosDeviceStateScenes>
	sceneSnapshots: Record<string, KairosDeviceStateSceneSnapshots>
	sceneLayers: Record<string, KairosDeviceStateSceneLayers>
	sceneLayerEffects: Record<string, KairosDeviceStateSceneLayerEffects>
	aux: Record<string, KairosDeviceStateAux>
	macros: Record<string, KairosDeviceStateMacros>
	clipPlayers: Record<number, KairosDeviceStateClipPlayers>
	ramRecPlayers: Record<number, KairosDeviceStateRamRecPlayers>
	imageStores: Record<number, KairosDeviceStateImageStores>
	soundPlayers: Record<number, KairosDeviceStateSoundPlayers>
}

export type KairosDeviceStateScenes =
	{ ref: SceneRef; state: Partial<UpdateSceneObject>; timelineObjIds: string[] } | undefined
export type KairosDeviceStateSceneSnapshots =
	| {
			ref: SceneSnapshotRef
			state: { active: boolean; properties: Partial<UpdateSceneSnapshotObject> }
			timelineObjIds: string[]
	  }
	| undefined

export type KairosDeviceStateSceneLayers =
	{ ref: SceneLayerRef; state: Partial<UpdateSceneLayerObject>; timelineObjIds: string[] } | undefined
export type KairosDeviceStateSceneLayerEffects =
	| { ref: SceneLayerEffectRef; state: TimelineContentKairosSceneAnySceneLayerEffect; timelineObjIds: string[] }
	| undefined

export type KairosDeviceStateAux =
	{ ref: AuxRef; state: Partial<UpdateAuxObject>; timelineObjIds: string[] } | undefined
export type KairosDeviceStateMacros =
	{ ref: MacroRef; state: { active: KairosMacroActiveState }; timelineObjIds: string[] } | undefined

export type KairosDeviceStateClipPlayers =
	| {
			ref: number
			state: {
				content: TimelineContentKairosPlayerState<MediaClipRef>
				instance: TimelineObjectInstance
				mappingOptions: MappingOptions
			}
			timelineObjIds: string[]
	  }
	| undefined

export type KairosDeviceStateRamRecPlayers =
	| {
			ref: number
			state: {
				content: TimelineContentKairosPlayerState<MediaRamRecRef>
				instance: TimelineObjectInstance
				mappingOptions: MappingOptions
			}
			timelineObjIds: string[]
	  }
	| undefined

export type KairosDeviceStateImageStores =
	| {
			ref: number
			state: {
				content: TimelineContentKairosImageStore
				mappingOptions: MappingKairosImageStore
			}

			timelineObjIds: string[]
	  }
	| undefined

export type KairosDeviceStateSoundPlayers =
	| {
			ref: number
			state: {
				content: TimelineContentKairosPlayerState<MediaSoundRef>
				instance: TimelineObjectInstance
				mappingOptions: MappingOptions
			}
			timelineObjIds: string[]
	  }
	| undefined

export class KairosStateBuilder {
	// Start out with default state:
	readonly #deviceState: KairosDeviceState = {
		stateTime: 0,
		scenes: {},
		sceneSnapshots: {},
		sceneLayers: {},
		sceneLayerEffects: {},
		aux: {},
		macros: {},
		clipPlayers: {},
		ramRecPlayers: {},
		imageStores: {},
		soundPlayers: {},
	}

	public static fromTimeline(
		timelineState: DeviceTimelineState<TSRTimelineContent>,
		mappings: Mappings<SomeMappingKairos>
	): KairosDeviceState {
		const builder = new KairosStateBuilder()

		// For every layer, augment the state
		for (const tlObject of timelineState.objects) {
			const content = tlObject.content

			const mapping = mappings[tlObject.layer] as Mapping<SomeMappingKairos> | undefined

			if (mapping && content.deviceType === DeviceType.KAIROS) {
				switch (mapping.options.mappingType) {
					case MappingKairosType.Scene:
						if (content.type === TimelineContentTypeKairos.SCENE) {
							builder._applyScene(mapping.options, content, tlObject.id)
						}
						break
					case MappingKairosType.SceneLayer:
						if (content.type === TimelineContentTypeKairos.SCENE_LAYER) {
							builder._applySceneLayer(mappings, mapping.options, content, tlObject.id)
						}
						break
					case MappingKairosType.SceneLayerEffect:
						if (content.type === TimelineContentTypeKairos.SCENE_LAYER_EFFECT) {
							builder._applySceneLayerEffect(mapping.options, content, tlObject.id)
						}
						break
					case MappingKairosType.Aux:
						if (content.type === TimelineContentTypeKairos.AUX) {
							builder._applyAux(mappings, mapping.options, content, tlObject.id)
						}
						break
					case MappingKairosType.Macro:
						if (content.type === TimelineContentTypeKairos.MACROS) {
							builder._applyMacro(content, tlObject.id)
						}
						break
					case MappingKairosType.ClipPlayer:
						if (content.type === TimelineContentTypeKairos.CLIP_PLAYER) {
							builder._applyClipPlayer(mapping.options, content, tlObject)
						}
						break
					case MappingKairosType.RamRecPlayer:
						if (content.type === TimelineContentTypeKairos.RAMREC_PLAYER) {
							builder._applyRamRecPlayer(mapping.options, content, tlObject)
						}
						break
					case MappingKairosType.ImageStore:
						if (content.type === TimelineContentTypeKairos.IMAGE_STORE) {
							builder._applyImageStore(
								mapping.options,
								{
									content,
									mappingOptions: mapping.options,
								},
								tlObject.id
							)
						}
						break
					case MappingKairosType.SoundPlayer:
						if (content.type === TimelineContentTypeKairos.SOUND_PLAYER) {
							builder._applySoundPlayer(mapping.options, content, tlObject)
						}
						break
					default:
						assertNever(mapping.options)
						break
				}
			}
		}
		builder.#deviceState.stateTime = timelineState.time

		return builder.#deviceState
	}

	private _mergeState<TState, TRef>(
		oldState:
			| {
					ref: TRef
					state: TState
					timelineObjIds: string[]
			  }
			| null
			| undefined,
		ref: TRef,
		state: TState,
		timelineObjId: string
	): { ref: TRef; state: TState; timelineObjIds: string[] } {
		return {
			ref: ref,
			state: { ...oldState?.state, ...state },
			timelineObjIds: oldState ? [...oldState.timelineObjIds, timelineObjId] : [timelineObjId],
		}
	}

	private _applyScene(mapping: MappingKairosScene, content: TimelineContentKairosScene, timelineObjId: string): void {
		if (!mapping.sceneName || mapping.sceneName.length === 0) return

		const sceneRef = refScene(mapping.sceneName)
		const sceneId = refToPath(sceneRef)

		// Perform a simple merge of the content into the state
		if (Object.keys(content.scene).length > 0) {
			this.#deviceState.scenes[sceneId] = this._mergeState(
				this.#deviceState.scenes[sceneId],
				sceneRef,
				content.scene,
				timelineObjId
			)
		}

		// Handle snapshots
		for (const snapshotInfo of Object.values<TimelineContentKairosSceneSnapshotInfo>(content.recallSnapshots)) {
			if (!snapshotInfo) continue

			const snapshotRef = refSceneSnapshot(sceneRef, snapshotInfo.ref)
			const snapshotId = refToPath(snapshotRef)

			this.#deviceState.sceneSnapshots[snapshotId] = this._mergeState(
				this.#deviceState.sceneSnapshots[snapshotId],
				snapshotRef,
				{
					active: snapshotInfo.active,
					properties: snapshotInfo.properties,
				},
				timelineObjId
			)
		}
	}

	private _applySceneLayer(
		mappings: Mappings<SomeMappingKairos>,
		mapping: MappingKairosSceneLayer,
		content: TimelineContentKairosSceneLayer,
		timelineObjId: string
	): void {
		if (!mapping.sceneName || mapping.sceneName.length === 0) return
		if (!mapping.layerName || mapping.layerName.length === 0) return

		const sceneLayerRef = refSceneLayer(refScene(mapping.sceneName), mapping.layerName)
		const sceneLayerId = refToPath(sceneLayerRef)

		const sceneLayerObj: Partial<UpdateSceneLayerObject> = omitUndefinedValues({
			...content.sceneLayer,
			sourceA: lookupMappingRef(mappings, content.sceneLayer.sourceA),
			sourcePgm: lookupMappingRef(mappings, content.sceneLayer.sourcePgm),
			sourcePst: lookupMappingRef(mappings, content.sceneLayer.sourcePst),
		})

		// Perform a simple merge of the content into the state
		this.#deviceState.sceneLayers[sceneLayerId] = this._mergeState(
			this.#deviceState.sceneLayers[sceneLayerId],
			sceneLayerRef,
			sceneLayerObj,
			timelineObjId
		)
	}
	private _applySceneLayerEffect(
		mapping: MappingKairosSceneLayerEffect,
		content: TimelineContentKairosSceneLayerEffect,
		timelineObjId: string
	): void {
		if (!mapping.sceneName || mapping.sceneName.length === 0) return
		if (!mapping.layerName || mapping.layerName.length === 0) return

		if (content.effect.type !== mapping.effectType) return

		const effectName = getLayerEffectEffectName(mapping)
		if (effectName.length === 0) return

		const sceneLayerRef = refSceneLayer(refScene(mapping.sceneName), mapping.layerName)
		const sceneLayerEffectRef = refSceneLayerEffect(sceneLayerRef, effectName)

		const sceneLayerEffectKey = refToPath(sceneLayerEffectRef)

		const sceneLayerEffectObj: TimelineContentKairosSceneAnySceneLayerEffect = content.effect

		// Perform a simple merge of the content into the state
		this.#deviceState.sceneLayerEffects[sceneLayerEffectKey] = this._mergeState(
			this.#deviceState.sceneLayerEffects[sceneLayerEffectKey],
			sceneLayerEffectRef,
			sceneLayerEffectObj,
			timelineObjId
		)
	}

	private _applyAux(
		mappings: Mappings<SomeMappingKairos>,
		mapping: MappingKairosAux,
		content: TimelineContentKairosAux,
		timelineObjId: string
	): void {
		if (!mapping.auxName || mapping.auxName.length === 0) return

		const auxRef = refAuxName(mapping.auxName)
		const auxId = refToPath(auxRef)

		const aux: Partial<UpdateAuxObject> = omitUndefinedValues({
			...content.aux,
			source: lookupMappingRef(mappings, content.aux.source),
		})

		// Perform a simple merge of the content into the state
		this.#deviceState.aux[auxId] = this._mergeState(this.#deviceState.aux[auxId], auxRef, aux, timelineObjId)
	}

	private _applyMacro(content: TimelineContentKairosMacros, timelineObjId: string): void {
		for (const macroInfo of Object.values<TimelineContentKairosMacroInfo>(content.macros)) {
			if (!macroInfo) continue

			const macroRef = refMacro(macroInfo.ref)
			const macroId = refToPath(macroRef)

			this.#deviceState.macros[macroId] = this._mergeState(
				this.#deviceState.macros[macroId],
				macroRef,
				{
					active: macroInfo.active,
				},
				timelineObjId
			)
		}
	}

	private _applyClipPlayer(
		mapping: MappingKairosClipPlayer,
		content: TimelineContentKairosClipPlayer,
		timelineObj: DeviceTimelineStateObject<TSRTimelineContent>
	): void {
		if (typeof mapping.playerId !== 'number' || mapping.playerId < 1) return

		const playerId = mapping.playerId

		this.#deviceState.clipPlayers[playerId] = this._mergeState(
			this.#deviceState.clipPlayers[playerId],
			playerId,
			{
				content: patchPlayerStateForLookahead(content.clipPlayer, timelineObj.isLookahead),
				instance: timelineObj.instance,
				mappingOptions: {
					framerate: mapping.framerate,
					clearPlayerOnStop: mapping.clearPlayerOnStop,
				},
			},
			timelineObj.id
		)
	}

	private _applyRamRecPlayer(
		mapping: MappingKairosRamRecPlayer,
		content: TimelineContentKairosRamRecPlayer,
		timelineObj: DeviceTimelineStateObject<TSRTimelineContent>
	): void {
		if (typeof mapping.playerId !== 'number' || mapping.playerId < 1) return

		const playerId = mapping.playerId

		this.#deviceState.ramRecPlayers[playerId] = this._mergeState(
			this.#deviceState.ramRecPlayers[playerId],
			playerId,
			{
				content: patchPlayerStateForLookahead(content.ramRecPlayer, timelineObj.isLookahead),
				instance: timelineObj.instance,
				mappingOptions: {
					framerate: mapping.framerate,
					clearPlayerOnStop: mapping.clearPlayerOnStop,
				},
			},
			timelineObj.id
		)
	}

	private _applyImageStore(
		mapping: MappingKairosImageStore,
		state: {
			mappingOptions: MappingKairosImageStore
			content: TimelineContentKairosImageStore
		},
		timelineObjId: string
	): void {
		if (typeof mapping.playerId !== 'number' || mapping.playerId < 1) return

		const playerId = mapping.playerId

		this.#deviceState.imageStores[playerId] = this._mergeState(
			this.#deviceState.imageStores[playerId],
			playerId,
			state,
			timelineObjId
		)
	}

	private _applySoundPlayer(
		mapping: MappingKairosSoundPlayer,
		content: TimelineContentKairosSoundPlayer,
		timelineObj: DeviceTimelineStateObject<TSRTimelineContent>
	): void {
		if (typeof mapping.playerId !== 'number' || mapping.playerId < 1) return

		const playerId = mapping.playerId

		this.#deviceState.soundPlayers[playerId] = this._mergeState(
			this.#deviceState.soundPlayers[playerId],
			playerId,
			{
				content: patchPlayerStateForLookahead(content.soundPlayer, timelineObj.isLookahead),
				instance: timelineObj.instance,
				mappingOptions: {
					framerate: mapping.framerate,
					clearPlayerOnStop: mapping.clearPlayerOnStop,
				},
			},
			timelineObj.id
		)
	}
}
export type MappingOptions = {
	framerate?: number
	clearPlayerOnStop?: boolean
}

function patchPlayerStateForLookahead<TClip>(
	playerState: TimelineContentKairosPlayerState<TClip>,
	isLookahead: boolean | undefined
): TimelineContentKairosPlayerState<TClip> {
	if (!isLookahead) return playerState

	return {
		...playerState,
		// Should always be paused in lookahead
		playing: false,
		// If no seek, enforce it to the start to allow back to back objects with the same media
		seek: playerState.seek ?? 0,
	}
}
function lookupMappingRef(
	mappings: Mappings<SomeMappingKairos>,
	ref: AnySourceRef | undefined | KairosTSRMappingRef
): AnySourceRef | undefined
function lookupMappingRef(
	mappings: Mappings<SomeMappingKairos>,
	ref: AnySourceRef | string | undefined | KairosTSRMappingRef
): AnySourceRef | string | undefined
function lookupMappingRef(
	mappings: Mappings<SomeMappingKairos>,
	ref: AnySourceRef | string | undefined | KairosTSRMappingRef
): AnySourceRef | string | undefined {
	if (ref === undefined) return undefined
	if (typeof ref === 'string') return ref

	if (isKairosTSRMappingRef(ref)) {
		const mapping = mappings[ref.layer] as Mapping<SomeMappingKairos> | undefined
		if (mapping?.device === DeviceType.KAIROS) {
			switch (mapping.options.mappingType) {
				case MappingKairosType.Scene:
					return refScene(mapping.options.sceneName)
				case MappingKairosType.ClipPlayer:
					return refClipPlayer(mapping.options.playerId)
				case MappingKairosType.RamRecPlayer:
					return refRamRecorder(mapping.options.playerId)
				case MappingKairosType.ImageStore:
					return refImageStore(mapping.options.playerId)
				case MappingKairosType.SoundPlayer:
				case MappingKairosType.SceneLayer:
				case MappingKairosType.SceneLayerEffect:
				case MappingKairosType.Aux:
				case MappingKairosType.Macro:
					return undefined // Not supported as SourceRef
				default: {
					assertNever(mapping.options)
					return undefined
				}
			}
		}
		return undefined
	}

	return ref
}
function isKairosTSRMappingRef(ref: any): ref is KairosTSRMappingRef {
	return typeof ref === 'object' && ref !== null && 'realm' in ref && ref.realm === 'tsr-mapping'
}
function omitUndefinedValues<T extends object>(obj: T): T {
	for (const key of Object.keys(obj) as (keyof T)[]) {
		if (obj[key] === undefined) delete obj[key]
	}
	return obj
}
export function getLayerEffectEffectName(mapping: MappingKairosSceneLayerEffect): string[] {
	if (mapping.effectName && mapping.effectName.length > 0) return mapping.effectName

	// else, use default Effect Name:
	if (mapping.effectType === 'crop') return ['Crop']
	else if (mapping.effectType === 'transform2D') return ['Transform2D']
	else if (mapping.effectType === 'luminanceKey') return ['LuminanceKey']
	else if (mapping.effectType === 'chromaKey') return ['ChromaKey']
	else if (mapping.effectType === 'yUVCorrection') return ['YUVCorrection']
	else if (mapping.effectType === 'rGBCorrection') return ['RGBCorrection']
	else if (mapping.effectType === 'lUTCorrection') return ['LUTCorrection']
	else if (mapping.effectType === 'virtualPTZ') return ['VirtualPTZ']
	else if (mapping.effectType === 'toneCurveCorrection') return ['ToneCurveCorrection']
	else if (mapping.effectType === 'matrixCorrection') return ['MatrixCorrection']
	else if (mapping.effectType === 'temperatureCorrection') return ['TemperatureCorrection']
	else if (mapping.effectType === 'linearKey') return ['LinearKey']
	else if (mapping.effectType === 'position') return ['Position']
	else if (mapping.effectType === 'pCrop') return ['PCrop']
	else if (mapping.effectType === 'filmLook') return ['FilmLook']
	else if (mapping.effectType === 'glowEffect') return ['GlowEffect']
	else {
		assertNever(mapping.effectType)
		return []
	}
}
