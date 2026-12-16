import { expect } from 'vitest'
import type { DeviceOptionsAny } from 'timeline-state-resolver-types'
import type { Mock } from 'vitest'

import { ConnectionManager } from '../service/ConnectionManager.js'
import { MockTime } from './mockTime.js'
import type { DeviceOptionsCasparCGInternal } from '../integrations/casparCG/index.js'
import type { DeviceOptionsVizMSEInternal } from '../integrations/vizMSE/index.js'

export type DeviceOptionsAnyInternal = DeviceOptionsAny | DeviceOptionsVizMSEInternal | DeviceOptionsCasparCGInternal

/**
 * Just a wrapper to :any type, to be used in tests only
 */
export function getMockCall(fcn: Mock, callIndex: number, paramIndex: number): any {
	return fcn.mock.calls[callIndex][paramIndex]
}
export async function addConnections(
	connManager: ConnectionManager,
	connections: Record<string, DeviceOptionsAnyInternal>,
	waitForInit = true
): Promise<void> {
	const connectionIds = Object.keys(connections)
	const addedConns: string[] = []

	let resolveAdded: undefined | (() => void) = undefined
	const psAdded = new Promise<void>((resolveCb) => (resolveAdded = resolveCb))
	const cb = (id: string) => {
		addedConns.push(id)

		if (resolveAdded && addedConns.length === connectionIds.length) {
			resolveAdded()
			if (waitForInit) {
				connManager.removeListener('connectionInitialised', cb)
			} else {
				connManager.removeListener('connectionAdded', cb)
			}
		}
	}
	if (waitForInit) {
		connManager.on('connectionInitialised', cb)
	} else {
		connManager.on('connectionAdded', cb)
	}

	connManager.setConnections(connections)

	await psAdded
}

export async function removeConnections(
	connManager: ConnectionManager,
	connections: Record<string, DeviceOptionsAny>,
	toBeRemoved: string[]
): Promise<void> {
	const addedConns: string[] = []

	let resolveAdded: undefined | (() => void) = undefined
	const psAdded = new Promise<void>((resolveCb) => (resolveAdded = resolveCb))
	connManager.on('connectionRemoved', (id) => {
		addedConns.push(id)

		if (resolveAdded && addedConns.length === toBeRemoved.length) resolveAdded()
	})

	connManager.setConnections(connections)

	await psAdded
}

export async function awaitNextRemoval(connManager: ConnectionManager): Promise<void> {
	return new Promise((resolve) => {
		connManager.once('connectionRemoved', () => {
			resolve()
		})
	})
}

// Excend jest.expect in functionality and typings
expect.extend({
	toBeCloseTo(received: number, target: number, diff: number) {
		const pass = Math.abs(received - target) <= diff
		return {
			message: () => `expected ${received} to be close to ${target} (within ${diff})`,
			pass: pass,
		}
	},
})
declare global {
	namespace jest {
		interface Expect {
			toBeCloseTo(target: number, diff: number): any
		}
	}
}
/** Not affected by vi.useFakeTimers() */
const realSetTimeout = setTimeout

/** Sleep for a number of milliseconds, not affected by vi.useFakeTimers() */
export async function waitTime(ms: number): Promise<void> {
	return new Promise((resolve) => realSetTimeout(resolve, ms))
}

/** The current time, not affected by vi.useFakeTimers() */
export const realTimeNow = Date.now.bind(Date)
/**
 * Executes {expectFcn} intermittently until it doesn't throw anymore.
 * Waits up to {maxWaitTime} ms, then throws the latest error.
 * Useful in unit-tests as a way to wait until a predicate is fulfilled.
 */
export async function waitUntil(
	expectFcn: () => void | Promise<void>,
	maxWaitTime: number,
	mockTime?: MockTime
): Promise<void> {
	const startTime = realTimeNow()

	const previousErrors: string[] = []

	while (true) {
		await mockTime?.advanceTimeTicks(100)
		await waitTime(100)
		try {
			await Promise.resolve(expectFcn())
			return
		} catch (err) {
			const errorStr = `${err}`
			if (previousErrors.length) {
				const previousError = previousErrors[previousErrors.length - 1]
				if (errorStr !== previousError) {
					previousErrors.push(errorStr)
				}
			} else {
				previousErrors.push(errorStr)
			}

			const waitedTime = realTimeNow() - startTime
			if (waitedTime > maxWaitTime) {
				console.log(`waitUntil: waited for ${waitedTime} ms, giving up (maxWaitTime: ${maxWaitTime}).`)
				console.log(`Previous errors: \n${previousErrors.join('\n')}`)

				throw err
			}
			// else ignore error and try again later
		}
	}
}
