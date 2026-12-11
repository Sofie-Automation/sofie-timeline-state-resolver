// @ts-check

import { generateEslintConfig } from '@sofie-automation/code-standard-preset/eslint/main.mjs'

const extendedRules = await generateEslintConfig({
	// ignores: ['vitest.config.ts'],
	// testRunner: 'vitest',
})

extendedRules.push({
	files: ['./packages/timeline-state-resolver/**/*.ts'],
	rules: {
		// Temporary disable rules
		'@typescript-eslint/explicit-module-boundary-types': 0,
		'@typescript-eslint/no-non-null-assertion': 0,
		'@typescript-eslint/ban-ts-comment': 0,
		'@typescript-eslint/no-namespace': 0,
	},
})

// The package compiles with `noImplicitAny: false`, so an unknown key such as `table['typo']`
// silently becomes `any`. New integrations opt in to the type-aware checks that catch it.
extendedRules.push({
	files: ['./packages/timeline-state-resolver/src/integrations/canonPTZ/**/*.ts'],
	rules: {
		'@typescript-eslint/no-unsafe-argument': 'error',
		'@typescript-eslint/no-unsafe-assignment': 'error',
		'@typescript-eslint/no-unsafe-call': 'error',
		'@typescript-eslint/no-unsafe-member-access': 'error',
		'@typescript-eslint/no-unsafe-return': 'error',
	},
})

// Test files in timeline-state-resolver-types import packages from the monorepo
// that are not listed as explicit devDependencies (they're available via hoisting)
extendedRules.push({
	files: ['./packages/timeline-state-resolver-types/src/__tests__/**'],
	rules: {
		'n/no-extraneous-import': 0,
	},
})

// Some specific rules for the tools, which are less strict
extendedRules.push({
	files: ['./packages/timeline-state-resolver-tools/bin/*.mjs'],
	rules: {
		'n/no-unpublished-bin': 0, // These all get flagged for some reason
		'n/no-process-exit': 0, // These are CLI tools
	},
})

// Scripts are looser with some rules
extendedRules.push({
	files: ['scripts/*'],
	rules: {
		'n/no-process-exit': 0,
	},
})

export default extendedRules
