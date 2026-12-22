import { MockTime } from './mockTime.js'
import { DoOnTime, SendMode } from '../devices/doOnTime.js'

describe('DoOnTime', () => {
	const mockTime = new MockTime()
	beforeEach(() => {
		mockTime.init()
	})

	test('Burst', async () => {
		const d = new DoOnTime(() => {
			return mockTime.now
		}, SendMode.BURST)
		const onError = jest.fn((...args) => {
			console.log(...args)
		})
		const onSlowCommand = jest.fn()

		d.on('error', onError)
		d.on('slowCommand', onSlowCommand)
		expect(Date.now()).toEqual(10000)

		const f = jest.fn()

		d.queue(10100, undefined, () => {
			f('a', Date.now())
		})
		d.queue(10300, undefined, () => {
			f('b', Date.now())
		})
		d.queue(10200, undefined, () => {
			f('c', Date.now())
		})

		expect(f).toHaveBeenCalledTimes(0)

		await mockTime.advanceTimeToTicks(10090)

		expect(f).toHaveBeenCalledTimes(0)

		expect(d.getQueue()).toHaveLength(3)

		await mockTime.advanceTimeToTicks(12000)

		expect(onError).toHaveBeenCalledTimes(0)
		expect(onSlowCommand).toHaveBeenCalledTimes(0)

		expect(f).toHaveBeenCalledTimes(3)
		expect(f).toHaveBeenNthCalledWith(1, 'a', 10100)
		expect(f).toHaveBeenNthCalledWith(2, 'c', 10200)
		expect(f).toHaveBeenNthCalledWith(3, 'b', 10300)

		d.dispose()
	})
	test('In Order', async () => {
		const d = new DoOnTime(
			() => {
				return mockTime.now
			},
			SendMode.IN_ORDER,
			{
				limitSlowSentCommand: 50,
			}
		)
		const onError = jest.fn((...args) => {
			console.log(...args)
		})
		const onSlowCommand = jest.fn()
		d.on('error', onError)
		d.on('slowCommand', onSlowCommand)
		expect(Date.now()).toEqual(10000)

		const f = jest.fn()

		// Default queue:
		d.queue(10100, undefined, async () => {
			f('a', Date.now())
			await wait(1000)
		})
		d.queue(10300, undefined, async () => {
			f('b', Date.now())
			await wait(1000)
		})
		d.queue(10200, undefined, async () => {
			f('c', Date.now())
			await wait(1000)
		})

		await mockTime.advanceTimeToTicks(15000)

		expect(onError).toHaveBeenCalledTimes(0)
		expect(onSlowCommand).toHaveBeenCalledTimes(2)

		expect(f).toHaveBeenCalledTimes(3)
		expect(f).toHaveBeenNthCalledWith(1, 'a', 10100)
		expect(f).toHaveBeenNthCalledWith(2, 'c', 11100)
		expect(f).toHaveBeenNthCalledWith(3, 'b', 12100)

		d.dispose()
	})
	test('In Order, queues', async () => {
		const d = new DoOnTime(
			() => {
				return mockTime.now
			},
			SendMode.IN_ORDER,
			{
				limitSlowSentCommand: 50,
			}
		)
		const onError = jest.fn((...args) => {
			console.log(...args)
		})
		const onSlowCommand = jest.fn()
		d.on('error', onError)
		d.on('slowCommand', onSlowCommand)
		expect(Date.now()).toEqual(10000)

		const f = jest.fn()

		d.queue(10100, 'queue_a', async () => {
			f('a', Date.now())
			await wait(1000)
		})
		d.queue(10300, 'queue_a', async () => {
			f('b', Date.now())
			await wait(1000)
		})
		d.queue(10200, 'queue_a', async () => {
			f('c', Date.now())
			await wait(1000)
		})

		d.queue(10100, 'queue_b', async () => {
			f('a', Date.now())
			await wait(1000)
		})
		d.queue(10300, 'queue_b', async () => {
			f('b', Date.now())
			await wait(1000)
		})
		d.queue(10200, 'queue_b', async () => {
			f('c', Date.now())
			await wait(1000)
		})

		await mockTime.advanceTimeToTicks(15000)

		expect(onError).toHaveBeenCalledTimes(0)
		expect(onSlowCommand).toHaveBeenCalledTimes(4)

		expect(f).toHaveBeenCalledTimes(6)
		expect(f).toHaveBeenNthCalledWith(1, 'a', 10100)
		expect(f).toHaveBeenNthCalledWith(2, 'a', 10100)

		expect(f).toHaveBeenNthCalledWith(3, 'c', 11100)
		expect(f).toHaveBeenNthCalledWith(4, 'c', 11100)

		expect(f).toHaveBeenNthCalledWith(5, 'b', 12100)
		expect(f).toHaveBeenNthCalledWith(6, 'b', 12100)

		d.dispose()
	})
	test.each([SendMode.BURST, SendMode.IN_ORDER])('queues are pruned once sent (mode %s)', async (sendMode) => {
		const d = new DoOnTime(() => {
			return mockTime.now
		}, sendMode)
		const onError = jest.fn()
		d.on('error', onError)

		const f = jest.fn()
		d.queue(10100, 'a', () => f('a1'))
		d.queue(10100, 'a', () => f('a2'))
		d.queue(10200, 'b', () => f('b1'))

		await mockTime.advanceTimeToTicks(10500)

		expect(f).toHaveBeenCalledTimes(3)
		expect(onError).toHaveBeenCalledTimes(0)
		expect((d as any)._queues.size).toBe(0)
		expect((d as any)._commandsToSendNow.size).toBe(0)

		d.dispose()
	})

	test('dispose stops in-order commands which are already waiting to be sent', async () => {
		const d = new DoOnTime(() => {
			return mockTime.now
		}, SendMode.IN_ORDER)
		const onError = jest.fn()
		d.on('error', onError)

		// The first command is held open, so the others are left waiting their turn
		let releaseFirst: () => void = () => null
		const f = jest.fn()
		d.queue(10100, undefined, async () => {
			f('a')
			return new Promise<void>((resolve) => (releaseFirst = resolve))
		})
		d.queue(10100, undefined, () => f('b'))
		d.queue(10100, undefined, () => f('c'))

		await mockTime.advanceTimeToTicks(10150)
		expect(f).toHaveBeenCalledTimes(1)
		expect(f).toHaveBeenNthCalledWith(1, 'a')

		d.dispose()
		releaseFirst()
		await mockTime.advanceTimeToTicks(12000)

		expect(f).toHaveBeenCalledTimes(1)
		expect(onError).toHaveBeenCalledTimes(0)
	})

	test('dispose stops all execution', async () => {
		const d = new DoOnTime(() => {
			return mockTime.now
		}, SendMode.BURST)
		const onError = jest.fn()
		d.on('error', onError)

		const f = jest.fn()

		// Queue several, as each one schedules a check
		d.queue(10100, undefined, () => f('a'))
		d.queue(10200, undefined, () => f('b'))

		d.dispose()
		expect(d.getQueue()).toHaveLength(0)
		expect(jest.getTimerCount()).toBe(0)

		// Anything queued after dispose must not be executed either
		d.queue(10300, undefined, () => f('c'))
		expect(jest.getTimerCount()).toBe(0)
		expect(d.getQueue()).toHaveLength(0)

		await mockTime.advanceTimeToTicks(12000)

		expect(f).toHaveBeenCalledTimes(0)
		expect(onError).toHaveBeenCalledTimes(0)
		expect(jest.getTimerCount()).toBe(0)
	})
	test('queue validates its arguments', () => {
		const d = new DoOnTime(() => mockTime.now, SendMode.BURST)

		expect(() => d.queue(-1, undefined, () => undefined)).toThrow('time argument must be >= 0')
		expect(() => d.queue(NaN, undefined, () => undefined)).toThrow('time argument must be >= 0')
		expect(() => d.queue(10100, undefined, 'not a function' as any)).toThrow('fcn argument must be a function')
		expect(d.getQueue()).toHaveLength(0)

		d.dispose()
	})

	test('passes all arguments to the function', async () => {
		const d = new DoOnTime(() => mockTime.now, SendMode.BURST)
		const f = jest.fn()

		d.queue(10100, undefined, f)
		// More arguments than the old overloads supported
		d.queue(10100, undefined, f, 'a', 2, { c: 3 }, ['d'])

		await mockTime.advanceTimeToTicks(10200)

		expect(f).toHaveBeenCalledTimes(2)
		expect(f).toHaveBeenNthCalledWith(1)
		expect(f).toHaveBeenNthCalledWith(2, 'a', 2, { c: 3 }, ['d'])

		d.dispose()
	})

	test('getQueue and clearing the queue', async () => {
		const d = new DoOnTime(() => mockTime.now, SendMode.BURST)
		const f = jest.fn()

		const idA1 = d.queue(10100, 'a', f, 'a1')
		const idA2 = d.queue(10200, 'a', f, 'a2')
		const idB1 = d.queue(10200, 'b', f, 'b1')
		const idB2 = d.queue(10300, 'b', f, 'b2')
		const idDefault = d.queue(10400, undefined, f, 'default')

		expect(d.getQueue()).toEqual([
			{ id: idA1, queueId: 'a', time: 10100, args: ['a1'] },
			{ id: idA2, queueId: 'a', time: 10200, args: ['a2'] },
			{ id: idB1, queueId: 'b', time: 10200, args: ['b1'] },
			{ id: idB2, queueId: 'b', time: 10300, args: ['b2'] },
			{ id: idDefault, queueId: '_', time: 10400, args: ['default'] },
		])

		// Only strictly after the time
		d.clearQueueAfter(10300)
		expect(d.getQueue().map((q) => q.args[0])).toEqual(['a1', 'a2', 'b1', 'b2'])

		// Including the time itself
		expect(d.clearQueueNowAndAfter(10200)).toBe(3)
		expect(d.getQueue().map((q) => q.args[0])).toEqual(['a1'])
		expect((d as any)._queues.size).toBe(1) // the emptied queues have been pruned

		await mockTime.advanceTimeToTicks(10500)

		expect(f).toHaveBeenCalledTimes(1)
		expect(f).toHaveBeenCalledWith('a1')

		d.dispose()
	})

	test.each([SendMode.BURST, SendMode.IN_ORDER])(
		'errors are emitted, and sending continues (mode %s)',
		async (sendMode) => {
			const d = new DoOnTime(() => mockTime.now, sendMode)
			const onError = jest.fn()
			d.on('error', onError)

			const f = jest.fn()
			d.queue(10100, undefined, () => {
				throw new Error('sync')
			})
			d.queue(10100, undefined, async () => {
				throw new Error('async')
			})
			d.queue(10100, undefined, () => f('after'))

			await mockTime.advanceTimeToTicks(10500)

			expect(onError).toHaveBeenCalledTimes(2)
			expect(onError.mock.calls.map((c) => c[0].message).sort()).toEqual(['async', 'sync'])
			expect(f).toHaveBeenCalledWith('after')

			d.dispose()
		}
	)

	test('commandReport', async () => {
		const d = new DoOnTime(() => mockTime.now, SendMode.BURST)
		const onReport = jest.fn()
		d.on('commandReport', onReport)

		d.queue(10100, 'q', (_cmd: { serialize: () => string }) => undefined, { serialize: () => 'serialized' })
		d.queue(10100, 'q', (_cmd: string) => undefined, 'plain')

		await mockTime.advanceTimeToTicks(10200)

		expect(onReport).toHaveBeenCalledTimes(2)
		expect(onReport).toHaveBeenNthCalledWith(1, {
			added: 10000,
			prepareTime: 10100,
			plannedSend: 10100,
			send: 10100,
			queueId: 'q',
			// The mock clock advances in chunks, so this is only known to be at or after the send
			fullfilled: expect.any(Number),
			// Arguments which can serialize themselves are reported as such
			args: 'serialized',
		})
		expect(onReport).toHaveBeenNthCalledWith(2, expect.objectContaining({ args: ['plain'] }))
		expect(onReport.mock.calls[0][0].fullfilled).toBeGreaterThanOrEqual(10100)

		d.dispose()
	})

	test('slowFulfilledCommand', async () => {
		const d = new DoOnTime(() => mockTime.now, SendMode.BURST, { limitSlowFulfilledCommand: 50 })
		const onSlowFulfilled = jest.fn()
		const onSlowCommand = jest.fn()
		d.on('slowFulfilledCommand', onSlowFulfilled)
		d.on('slowCommand', onSlowCommand)

		d.queue(
			10100,
			undefined,
			async (_name: string) => {
				await wait(100)
			},
			'slow'
		)
		d.queue(
			10100,
			undefined,
			async (_name: string) => {
				await wait(10)
			},
			'fast'
		)

		await mockTime.advanceTimeToTicks(10500)

		expect(onSlowFulfilled).toHaveBeenCalledTimes(1)
		const info = onSlowFulfilled.mock.calls[0][0]
		expect(info).toMatchObject({ plannedSend: 10100, send: 10100, queueId: '_', args: JSON.stringify(['slow']) })
		expect(info.fulfilledDelay).toBeGreaterThan(50)

		expect(onSlowCommand).toHaveBeenCalledTimes(1)
		expect(onSlowCommand.mock.calls[0][0]).toMatch(/^Slow fulfilled command/)

		d.dispose()
	})
})
async function wait(time = 1) {
	return new Promise((resolve) => {
		setTimeout(resolve, time)
	})
}
