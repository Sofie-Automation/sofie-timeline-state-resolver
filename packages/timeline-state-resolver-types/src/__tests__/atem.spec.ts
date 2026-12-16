import { Enums as AtemStateEnums } from 'atem-state'
import { describe, expect, test } from 'vitest'

import { AtemTransitionStyle } from '../index.js'

describe('Atem types', () => {
	test('Atem types: TransitionStyle', async () => {
		expect(AtemTransitionStyle).toEqual(AtemStateEnums.TransitionStyle)
	})
})
