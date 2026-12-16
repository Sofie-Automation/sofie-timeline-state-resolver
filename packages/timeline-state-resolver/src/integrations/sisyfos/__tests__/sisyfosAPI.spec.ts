import { beforeEach, describe, expect, test, vi } from 'vitest'

import * as OSC from '../../../__mocks__/osc.js'
import { SisyfosApi } from '../../../integrations/sisyfos/connection.js'

const MockOSC = OSC.MockOSC

const orgSetTimeout = setTimeout

async function wait(time = 1) {
	return new Promise((resolve) => {
		orgSetTimeout(resolve, time)
	})
}

describe('SisyfosAPI', () => {
	vi.mock('osc', () => OSC)
	beforeEach(() => {
		vi.useFakeTimers()
	})
	test('Connectivity', async () => {
		const onError = vi.fn()
		const onInitialized = vi.fn()
		const onConnected = vi.fn()
		const onDisconnected = vi.fn()

		const sisyfos = new SisyfosApi()
		sisyfos.on('error', onError)
		sisyfos.on('initialized', onInitialized)
		sisyfos.on('connected', onConnected)
		sisyfos.on('disconnected', onDisconnected)

		// osc connection is closed
		expect(sisyfos.connected).toEqual(false)

		await sisyfos.connect('127.0.0.1', 1234)

		expect(sisyfos.connected).toEqual(true)

		// Failed reconnection attempt:
		MockOSC.connectionIsGood = false
		vi.advanceTimersByTime(3000)
		await wait(1)
		vi.advanceTimersByTime(3000)
		await wait(1)

		expect(sisyfos.connected).toEqual(false)
		expect(onDisconnected).toHaveBeenCalledTimes(1)

		// Successful reconnection attempt:
		MockOSC.connectionIsGood = true
		// Allow time to pass and triggers to run:
		vi.advanceTimersByTime(3000)
		await wait(1)
		vi.advanceTimersByTime(3000)
		await wait(1)

		expect(sisyfos.connected).toEqual(true)
		expect(onConnected).toHaveBeenCalledTimes(2)

		sisyfos.dispose()
		expect(sisyfos.connected).toEqual(false)

		expect(onDisconnected).toHaveBeenCalledTimes(2)
		expect(onError).toHaveBeenCalledTimes(0)
	})
	// testtodo('Functionality', async () => {
	// todo:

	// Commands.TOGGLE_PGM
	// Commands.TOGGLE_PST
	// Commands.SET_FADER
	// Commands.TAKE

	// })
})
