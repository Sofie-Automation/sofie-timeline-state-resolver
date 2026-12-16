import path from 'node:path'

import { defineConfig } from 'vitest/config'
import type { TestProjectInlineConfiguration } from 'vitest/config'

const packagesDir = path.join(import.meta.dirname, 'packages')

/** Resolve monorepo packages to their typescript sources, so that tests don't need them to be built first */
const sourceAliases = [
	{
		find: /^timeline-state-resolver-types$/,
		replacement: path.join(packagesDir, 'timeline-state-resolver-types/src/index.ts'),
	},
	{
		find: /^timeline-state-resolver-types\/dist\/(.+?)(\.js)?$/,
		replacement: path.join(packagesDir, 'timeline-state-resolver-types/src/$1.ts'),
	},
	{
		find: /^timeline-state-resolver-api$/,
		replacement: path.join(packagesDir, 'timeline-state-resolver-api/src/tsr-api.ts'),
	},
]

function packageProject(
	name: string,
	options: TestProjectInlineConfiguration['test'] = {}
): TestProjectInlineConfiguration {
	return {
		extends: false,
		resolve: { alias: sourceAliases },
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
