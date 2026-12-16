import path from 'node:path'

import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import type { TestProjectInlineConfiguration } from 'vitest/config'

const packagesDir = path.join(import.meta.dirname, 'packages')

/**
 * Resolve monorepo packages to their typescript sources (via the `tsr-source` export condition),
 * so that tests don't need them to be built first.
 * This isn't named `sofie-source`, as sofie-core enables that for its tests, and our sources aren't published
 */
const conditions = ['tsr-source', 'node']

/**
 * vitest also gives these conditions to node, which gets inherited by the real threads that some tests start.
 * Those run the built files without vite, so can't load the typescript sources.
 */
const viteOnlyConditions: Plugin = {
	name: 'vite-only-conditions',
	configResolved(config) {
		config.ssr.resolve = { ...config.ssr.resolve, conditions: [] }
	},
}

function packageProject(
	name: string,
	options: TestProjectInlineConfiguration['test'] = {}
): TestProjectInlineConfiguration {
	return {
		extends: false,
		plugins: [viteOnlyConditions],
		ssr: {
			resolve: { conditions },
		},
		test: {
			name,
			// vi.mock() looks for mocks of node_modules in `<root>/__mocks__`
			root: path.join(packagesDir, name, 'src'),
			include: ['**/__tests__/**/*.spec.{ts,js}'],
			exclude: ['**/node_modules/**', '**/dist/**'],
			environment: 'node',
			...options,
		},
	}
}

export default defineConfig({
	test: {
		root: packagesDir,
		projects: [
			packageProject('timeline-state-resolver', {
				setupFiles: ['./__mocks__/_setupMocks.ts'],
			}),
			packageProject('timeline-state-resolver-types'),
			packageProject('timeline-state-resolver-api'),
		],
		coverage: {
			// Opt-in per run with --coverage (as CI does), so that ordinary runs stay fast
			enabled: false,
			provider: 'v8',
			reportsDirectory: './coverage',
			reporter: ['text', 'lcov'],
			include: ['*/src/**/*.ts'],
			exclude: ['**/__tests__/**', '**/__mocks__/**', '**/node_modules/**', '**/dist/**'],
		},
	},
})
