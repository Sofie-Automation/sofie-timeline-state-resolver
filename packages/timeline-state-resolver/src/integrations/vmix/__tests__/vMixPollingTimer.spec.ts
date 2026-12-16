import { beforeEach, describe, expect, it, test, vi } from 'vitest'

import { VMixPollingTimer } from '../vMixPollingTimer.js'

describe('VMixPollingTimer', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	it('ticks in set intervals', () => {
		const interval = 1500
		const timer = new VMixPollingTimer(interval)

		const onTick = vi.fn()
		timer.on('tick', onTick)

		timer.start()
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(interval - 10)
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(10) // 1500
		expect(onTick).toHaveBeenCalledTimes(1)
		onTick.mockClear()

		vi.advanceTimersByTime(interval - 10) // 2990
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(10) // 3500
		expect(onTick).toHaveBeenCalledTimes(1)
	})

	test('calling start() multiple times does not produce excessive events', () => {
		const interval = 1500
		const timer = new VMixPollingTimer(interval)

		const onTick = vi.fn()
		timer.on('tick', onTick)

		timer.start()
		timer.start()
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(interval - 10)
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(10) // 1500
		expect(onTick).toHaveBeenCalledTimes(1)
		onTick.mockClear()

		timer.start()
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(interval - 10) // 2990
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(10) // 3500
		expect(onTick).toHaveBeenCalledTimes(1)
	})

	it('can be stopped', () => {
		const interval = 1500
		const timer = new VMixPollingTimer(interval)

		const onTick = vi.fn()
		timer.on('tick', onTick)

		timer.start()
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(interval) // 1500
		expect(onTick).toHaveBeenCalledTimes(1)
		onTick.mockClear()

		timer.stop()

		vi.advanceTimersByTime(interval) // 3000
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(interval) // 4500
		expect(onTick).not.toHaveBeenCalled()
	})

	it('can be postponed', () => {
		const interval = 1500
		const timer = new VMixPollingTimer(interval)

		const onTick = vi.fn()
		timer.on('tick', onTick)

		timer.start()
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(interval) // 1500
		expect(onTick).toHaveBeenCalledTimes(1)
		onTick.mockClear()

		const postponeTime = 5000
		timer.postponeNextTick(postponeTime)

		vi.advanceTimersByTime(interval) // 3000
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(postponeTime - interval - 10) // 6490
		expect(onTick).not.toHaveBeenCalled()

		vi.advanceTimersByTime(10) // 6500
		expect(onTick).toHaveBeenCalledTimes(1)
		onTick.mockClear()

		// it should return to normal interval
		vi.advanceTimersByTime(interval) // 8010
		expect(onTick).toHaveBeenCalledTimes(1)
	})
})
