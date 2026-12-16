import * as _ from 'underscore'
import { describe, expect, test } from 'vitest'

import * as TSR from '../index.js'

describe('index', () => {
	test('imports', () => {
		// Just verify the exports, to catch breaking changes in exports:
		const exports: string[] = _.sortBy(Object.keys(TSR), (k) => k)
		expect(exports).toMatchSnapshot()
	})
})
