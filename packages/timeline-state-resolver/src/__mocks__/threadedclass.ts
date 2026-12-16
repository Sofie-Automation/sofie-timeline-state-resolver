import path from 'node:path'
import { fileURLToPath } from 'node:url'

import origThreadedClassPkg, { ThreadedClassConfig } from 'threadedclass'

export * from 'threadedclass'

const distDir = fileURLToPath(new URL('../../dist', import.meta.url))

/**
 * The modules which are loaded through threadedClass.
 * These get imported from the sources, so that the tests don't need a build, and so that vi.mock() applies to them.
 */
const sourceModules: Record<string, () => Promise<any>> = {
	'AsyncResolver.js': async () => import('../AsyncResolver.js'),
	'service/DeviceInstance.js': async () => import('../service/DeviceInstance.js'),
	'integrations/casparCG/index.js': async () => import('../integrations/casparCG/index.js'),
	'integrations/vizMSE/index.js': async () => import('../integrations/vizMSE/index.js'),
}

/**
 * When not using threads, threadedClass does a native require() of the file in `dist`, which vitest has no control over.
 * Instead give it a module which returns the class that we have already loaded.
 */
export async function threadedClass(
	orgModule: string,
	orgExport: string,
	constructorArgs: any[],
	config?: ThreadedClassConfig
): Promise<any> {
	const modulePath = path.relative(distDir, orgModule).replaceAll('\\', '/')
	const importModule = sourceModules[modulePath]
	if (!importModule) throw new Error(`No source module defined for "${orgModule}"`)

	if (!config?.disableMultithreading) {
		// A real thread can only run the built version
		return origThreadedClassPkg.threadedClass<any, any>(orgModule, orgExport, constructorArgs as any, config)
	}

	const loadedClass = (await importModule())[orgExport]

	const loadedClasses = ((globalThis as any).__threadedClassSources ??= {})
	loadedClasses[orgExport] = loadedClass

	return origThreadedClassPkg.threadedClass<any, any>(
		fileURLToPath(new URL('./_threadedclass-module.cjs', import.meta.url)),
		orgExport,
		constructorArgs as any,
		config
	)
}

export default { ...origThreadedClassPkg, threadedClass }
