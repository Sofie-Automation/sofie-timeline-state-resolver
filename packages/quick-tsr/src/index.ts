import * as fs from 'fs'
import * as path from 'path'
import { pathToFileURL } from 'url'

import * as chokidar from 'chokidar'
import { Datastore, DeviceOptionsAny, Mappings, TSREventTypesMap, TSRTimeline } from 'timeline-state-resolver-types'
import * as _ from 'underscore'

import { TSRHandler } from './tsrHandler.js'

console.log('Starting Quick-TSR')

// const tsr = new TSRHandler(console.log)

/** Input folder relative to the package root (cwd). Defaults to `input`. */
let inputDir = 'input'
if (process.argv.length > 2) {
	inputDir = path.resolve(process.argv[2])
}

if (!fs.existsSync(inputDir) || !fs.statSync(inputDir).isDirectory()) {
	console.error(`Input folder does not exist or is not a directory: ${inputDir}`)
	console.error(`Usage: yarn start [input-folder]`)
	// eslint-disable-next-line n/no-process-exit -- exit on error
	process.exit(1)
}

const watcher = chokidar.watch(inputDir, { ignored: /^\./, persistent: true })

watcher
	.on('add', () => {
		reloadInput()
	})
	.on('change', (path, stats) => {
		reloadInput({ path, stats })
	})
	.on('unlink', () => {
		reloadInput()
	})
	.on('error', (error) => {
		console.error('Error', error)
	})

/** Everything that has been loaded from the files, including what isn't applied yet */
const loadedInput: Input = {
	devices: {},
	mappings: {},
	settings: {},
	timeline: [],
	datastore: {},
}
/** What has been applied to TSR. Incomplete while applyNewInput() is running */
const currentInput: Input = structuredClone(loadedInput)
let hasPendingInput = false
let applyingNewInput = false
let tsr = new TSRHandler()
let tsrInitialised = false
let reloadQueue = Promise.resolve()
function reloadInput(changed?: { path: string; stats: fs.Stats | undefined }) {
	// Run these one at a time, so that an older version of a file can't replace a newer one
	reloadQueue = reloadQueue.then(async () => doReloadInput(changed)).catch(console.error)
}
async function doReloadInput(changed?: { path: string; stats: fs.Stats | undefined }) {
	for (const filePath of getAllFilesInDirectory(inputDir)) {
		// Absolute path so input folders outside this package (e.g. another repo) resolve correctly.
		const importPath = path.resolve(filePath)

		if (importPath.match(/[/\\]_/)) {
			// ignore and folders files that begin with "_"
			continue
		}

		if (filePath.match(/\.ts$/)) {
			if (changed) {
				// Only update if the file has updated:
				const changedNorm = path.normalize(changed.path)
				const fileNorm = path.normalize(filePath)
				if (changedNorm !== fileNorm && path.resolve(changedNorm) !== path.resolve(fileNorm)) {
					continue
				}
			}

			try {
				// The query makes this load the current version of the file, as modules can't be removed from the cache
				const fileContents = await import(`${pathToFileURL(importPath).href}?t=${Date.now()}`)

				const fileInput: TSRInput = fileContents.input || {}

				if (fileInput.devices) {
					loadedInput.devices = {}
					_.each(fileInput.devices, (device: any, deviceId) => {
						loadedInput.devices[deviceId] = device
					})
				}
				if (fileInput.mappings) {
					loadedInput.mappings = {}
					_.each(fileInput.mappings, (mapping: any, mappingId) => {
						loadedInput.mappings[mappingId] = mapping
					})
				}
				if (fileInput.settings) {
					loadedInput.settings = {}
					_.each(fileInput.settings, (setting: any, settingId) => {
						// @ts-expect-error generic module applying
						loadedInput.settings[settingId] = setting
					})
				}

				if (fileInput.timeline) {
					loadedInput.timeline = []
					_.each(fileInput.timeline, (obj: any) => {
						loadedInput.timeline.push(obj)
					})
				}
				if (fileInput.datastore) {
					loadedInput.datastore = {}
					_.each(fileInput.datastore, (datastoreValue: any, datastoreKey) => {
						loadedInput.datastore[datastoreKey] = datastoreValue
					})
				}
			} catch (e) {
				console.error(`Failed to load file: ${importPath}`, e)
			}
		}
	}

	// react to changes:
	hasPendingInput = true
	triggerApplyNewInput()
}
function getAllFilesInDirectory(dir: string): string[] {
	const files = fs.readdirSync(dir)

	const filelist: string[] = []
	files.forEach((file) => {
		if (fs.statSync(path.join(dir, file)).isDirectory()) {
			getAllFilesInDirectory(path.join(dir, file)).forEach((innerFile) => {
				filelist.push(innerFile)
			})
		} else {
			filelist.push(path.join(dir, file))
		}
	})
	return filelist
}

function triggerApplyNewInput() {
	if (applyingNewInput || !hasPendingInput) return
	applyingNewInput = true

	hasPendingInput = false

	applyNewInput(structuredClone(loadedInput))
		.catch(console.error)
		.finally(() => {
			applyingNewInput = false
			// Apply anything that changed in the meantime
			triggerApplyNewInput()
		})
}
async function applyNewInput(newInput: Input): Promise<void> {
	if (!tsrInitialised || !_.isEqual(newInput.settings, currentInput.settings)) {
		console.log('')
		console.log('')
		console.log('************************ Settings changed ******************')
		currentInput.settings = structuredClone(newInput.settings)
		currentInput.devices = {}
		currentInput.mappings = {}
		currentInput.timeline = []

		tsrInitialised = false
		await tsr.destroy()

		tsr = new TSRHandler()
		await tsr.init(newInput.settings)
		tsrInitialised = true
	}

	if (!_.isEqual(newInput.devices, currentInput.devices)) {
		console.log('')
		console.log('')
		console.log('************************ Devices changed ******************')
		currentInput.devices = structuredClone(newInput.devices)
		currentInput.mappings = {}
		currentInput.timeline = []

		await tsr.setDevices(newInput.devices)

		setTimeout(() => {
			tsr.logMediaList().catch(console.error)
		}, 1000)
	}

	if (!_.isEqual(newInput.mappings, currentInput.mappings) || !_.isEqual(newInput.timeline, currentInput.timeline)) {
		console.log('')
		console.log('')
		console.log('************************ Timeline / Mappings changed ******************')
		currentInput.mappings = structuredClone(newInput.mappings)
		currentInput.timeline = structuredClone(newInput.timeline)

		// Check that layers are correct.
		newInput.timeline.forEach((obj) => {
			if (!newInput.mappings[obj.layer])
				console.error(`Object ${obj.id} refers to a layer/mapping that does not exist: "${obj.layer}"`)
		})

		tsr.setTimelineAndMappings(newInput.timeline, newInput.mappings)
	}
	if (!_.isEqual(newInput.datastore, currentInput.datastore)) {
		console.log('')
		console.log('')
		console.log('************************ Datastore changed ******************')
		currentInput.datastore = structuredClone(newInput.datastore)

		tsr.setDatastore(newInput.datastore)
	}
}

export type TSRInput = Partial<Input>

export interface Input {
	settings: TSRSettings
	devices: {
		[deviceId: string]: DeviceOptionsAny
	}
	mappings: Mappings
	timeline: TSRTimeline
	datastore: Datastore
}
export interface TSRSettings {
	multiThreading?: boolean
	multiThreadedResolver?: boolean
	logCommandReports?: boolean
	stateEvents?: {
		[deviceId: string]: {
			[K in keyof TSREventTypesMap]: TSREventTypesMap[K] extends Record<string, unknown>
				? { type: K; events: (string & keyof TSREventTypesMap[K])[] }
				: never
		}[keyof TSREventTypesMap]
	}
}

// ------------
reloadInput()
console.log(`Listening to changes in ${inputDir}...`)
