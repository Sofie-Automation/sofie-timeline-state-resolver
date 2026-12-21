/* eslint-disable vitest/expect-expect */
import { DeviceTimelineState } from 'timeline-state-resolver-api'
import {
	DeviceType,
	TimelineContentShotoku,
	TimelineContentTypeShotoku,
	TSRTimelineContent,
} from 'timeline-state-resolver-types'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import { ShotokuCommandType } from '../connection.js'
import { ShotokuCommandWithContext, ShotokuDevice, ShotokuDeviceState } from '../index.js'

const MOCKED_SOCKET_CONNECT = vi.fn((_: any, _2: any, cb: any) => cb())
const MOCKED_SOCKET_WRITE = vi.fn()
const SOCKET_EVENTS: Map<string, (...args: any[]) => void> = new Map()

vi.mock('net', () => {
	return {
		Socket: vi.fn(function () {
			return {
				connect: MOCKED_SOCKET_CONNECT,
				write: MOCKED_SOCKET_WRITE,
				on: (event: string, listener: (...args: any[]) => void) => {
					SOCKET_EVENTS.set(event, listener)
				},
				close: vi.fn(),
				destroy: vi.fn(),
			}
		}),
	}
})

async function getInitialisedDevice() {
	const dev = new ShotokuDevice(getDeviceContext())
	await dev.init({ host: 'localhost', port: 8082 })

	const cb = SOCKET_EVENTS.get('connect')
	if (cb) cb()

	return dev
}

describe('Shotoku Device', () => {
	describe('convertTimelineStateToDeviceState', () => {
		async function compareState(tlState: DeviceTimelineState<TSRTimelineContent>, expDevState: ShotokuDeviceState) {
			const device = await getInitialisedDevice()

			const actualState = device.convertTimelineStateToDeviceState(tlState)

			expect(actualState).toEqual(expDevState)
		}

		test('convert empty state', async () => {
			await compareState(createTimelineState({}), {
				shots: {},
				sequences: {},
			})
		})

		test('added shot', async () => {
			await compareState(
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content: {
							...DEFAULT_TL_CONTENT,

							shot: 1,
						},
					},
				}),
				{
					shots: {
						'1.1': {
							...DEFAULT_TL_CONTENT,
							shot: 1,
							fromTlObject: 'obj0',
						},
					},
					sequences: {},
				}
			)
		})

		test('added sequence', async () => {
			await compareState(
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content: {
							...DEFAULT_TL_CONTENT,
							type: TimelineContentTypeShotoku.SEQUENCE,

							sequenceId: 'sequence0',
							shots: [
								{
									offset: 0,
									shot: 1,
								},
								{
									offset: 100,
									shot: 2,
								},
							],
						},
					},
				}),
				{
					shots: {},
					sequences: {
						sequence0: {
							fromTlObject: 'obj0',
							shots: [
								{
									offset: 0,
									shot: 1,
								},
								{
									offset: 100,
									shot: 2,
								},
							],
						},
					},
				}
			)
		})
	})

	describe('diffState', () => {
		async function compareStates(
			oldDevState: ShotokuDeviceState | undefined,
			newDevState: ShotokuDeviceState,
			expCommands: ShotokuCommandWithContext[]
		) {
			const device = await getInitialisedDevice()

			const commands = device.diffStates(oldDevState, newDevState)

			expect(commands).toEqual(expCommands)
		}

		test('From undefined', async () => {
			await compareStates(
				undefined,
				{
					shots: {},
					sequences: {},
				},
				[]
			)
		})

		test('Empty states', async () => {
			await compareStates(
				{
					shots: {},
					sequences: {},
				},
				{
					shots: {},
					sequences: {},
				},
				[]
			)
		})

		test('Shot', async () => {
			await compareStates(
				{
					shots: {},
					sequences: {},
				},
				{
					shots: {
						'1.1': {
							...DEFAULT_TL_CONTENT,
							shot: 1,
							fromTlObject: 'obj0',
						},
					},
					sequences: {},
				},
				[
					{
						command: {
							type: ShotokuCommandType.Cut,
							shot: 1,
						},
						context: 'added: obj0',
						timelineObjId: 'obj0',
					},
				]
			)
		})

		test('Sequence', async () => {
			await compareStates(
				{
					shots: {},
					sequences: {},
				},
				{
					shots: {},
					sequences: {
						sequence0: {
							fromTlObject: 'obj0',
							shots: [
								{
									offset: 0,
									shot: 1,
								},
								{
									offset: 100,
									shot: 2,
								},
							],
						},
					},
				},
				[
					{
						command: {
							shots: [
								{
									type: ShotokuCommandType.Cut,
									offset: 0,
									shot: 1,
								},
								{
									type: ShotokuCommandType.Cut,
									offset: 100,
									shot: 2,
								},
							],
						},
						context: 'added: obj0',
						timelineObjId: 'obj0',
					},
				]
			)
		})
	})

	describe('sendCommand', () => {
		beforeEach(() => {
			MOCKED_SOCKET_WRITE.mockReset()
		})

		test('send a command', async () => {
			const dev = await getInitialisedDevice()

			dev.sendCommand({
				command: {
					type: ShotokuCommandType.Cut,
					shot: 1,
				},
				context: '',
				timelineObjId: '',
			}).catch((e) => {
				throw e
			})

			expect(MOCKED_SOCKET_WRITE).toHaveBeenCalledTimes(1)
			expect(MOCKED_SOCKET_WRITE).toHaveBeenCalledWith(
				Buffer.from([0xf9, 0x01, 0x02, 0x00, 0x01, 0x01, 0x00, 0x00, 0x42])
			)
		})

		test('send a sequence', async () => {
			vi.useFakeTimers({ now: 10000 })
			const dev = await getInitialisedDevice()

			dev.sendCommand({
				command: {
					shots: [
						{
							type: ShotokuCommandType.Cut,
							offset: 0,
							shot: 1,
						},
						{
							type: ShotokuCommandType.Cut,
							offset: 100,
							shot: 2,
						},
					],
				},
				context: '',
				timelineObjId: '',
			}).catch((e) => {
				throw e
			})

			vi.advanceTimersByTime(1)

			expect(MOCKED_SOCKET_WRITE).toHaveBeenCalledTimes(1)
			expect(MOCKED_SOCKET_WRITE).toHaveBeenCalledWith(
				Buffer.from([0xf9, 0x01, 0x02, 0x00, 0x01, 0x01, 0x00, 0x00, 0x42])
			)

			vi.advanceTimersByTime(1000)

			expect(MOCKED_SOCKET_WRITE).toHaveBeenCalledTimes(2)
			expect(MOCKED_SOCKET_WRITE).toHaveBeenCalledWith(
				Buffer.from([0xf9, 0x01, 0x02, 0x00, 0x01, 0x02, 0x00, 0x00, 0x41])
			)
		})
	})
})

function createTimelineState(
	objs: Record<string, { id: string; layer: string; content: TimelineContentShotoku }>
): DeviceTimelineState<TSRTimelineContent> {
	return {
		time: 10,
		objects: Object.values<any>(objs),
	}
}
const DEFAULT_TL_CONTENT: {
	deviceType: DeviceType.SHOTOKU
	type: TimelineContentTypeShotoku.SHOT
} = {
	deviceType: DeviceType.SHOTOKU,
	type: TimelineContentTypeShotoku.SHOT,
}
