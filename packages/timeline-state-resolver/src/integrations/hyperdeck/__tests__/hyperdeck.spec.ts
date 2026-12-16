import { promisify } from 'util'

import { StatusCode, TransportStatus } from 'timeline-state-resolver-types'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import * as HyperdeckConnection from '../../../__mocks__/hyperdeck-connection.js'
import { MockTime } from '../../../__tests__/mockTime.js'
import { literal } from '../../../lib.js'
import { HyperdeckDevice } from '../index.js'
import { getDefaultHyperdeckState, HyperdeckDeviceState } from '../stateBuilder.js'

const sleep = promisify(setTimeout)

async function waitForConnection(device: HyperdeckDevice) {
	for (let i = 0; i < 10; i++) {
		await sleep(10)
		if (device.connected) break
	}
	if (!device.connected) throw new Error('Mock device failed to report connected')
}

describe('Hyperdeck', () => {
	vi.mock('hyperdeck-connection', () => HyperdeckConnection)

	const mockTime = new MockTime()
	beforeEach(() => {
		mockTime.init()
	})

	test('Check Status', async () => {
		const device = new HyperdeckDevice(getDeviceContext())

		try {
			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HYPERDECK_NOT_CONNECTED',
						context: {
							deviceName: 'Hyperdeck',
							host: '',
							port: 9993,
						},
						message: 'Not connected',
					},
				],
			})

			await device.init({
				host: '127.0.0.1',
			})
			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HYPERDECK_NOT_CONNECTED',
						context: {
							deviceName: 'Hyperdeck',
							host: '127.0.0.1',
							port: 9993,
						},
						message: 'Not connected',
					},
				],
			})

			const mocks = HyperdeckConnection.Hyperdeck.getMockInstances()
			expect(mocks).toHaveLength(1)
			const mockConnection = mocks[0]

			// Disconnect
			mockConnection.emit('disconnected')
			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HYPERDECK_NOT_CONNECTED',
						context: {
							deviceName: 'Hyperdeck',
							host: '127.0.0.1',
							port: 9993,
						},
						message: 'Not connected',
					},
				],
			})
		} finally {
			await device.terminate()
		}
	})

	test('Check Status: Recording time', async () => {
		const device = new HyperdeckDevice(getDeviceContext())

		try {
			await device.init({
				host: '127.0.0.1',
				minRecordingTime: 10 * 60,
			})

			// Check OK once connected
			await waitForConnection(device)

			// Setup the mock and listen for commands
			const mocks = HyperdeckConnection.Hyperdeck.getMockInstances()
			expect(mocks).toHaveLength(1)
			const mockConnection = mocks[0]
			const sentCommands: HyperdeckConnection.Commands.AbstractCommand<any>[] = []
			const mockHandler = vi.fn(
				async (
					command: HyperdeckConnection.Commands.AbstractCommand<any>
				): Promise<HyperdeckConnection.Commands.SlotInfoCommandResponse> => {
					sentCommands.push(command)

					throw new Error('Unexpected command')
				}
			)
			mockConnection.setMockCommandReceiver(mockHandler)

			// Run with plenty of time left
			mockHandler.mockImplementation(async (command: HyperdeckConnection.Commands.AbstractCommand<any>) => {
				sentCommands.push(command)

				if (command instanceof HyperdeckConnection.Commands.SlotInfoCommand) {
					return literal<HyperdeckConnection.Commands.SlotInfoCommandResponse>({
						slotId: command.slotId ?? 999,
						status:
							command.slotId == 1
								? HyperdeckConnection.SlotStatus.MOUNTED
								: HyperdeckConnection.SlotStatus.EMPTY,
						volumeName: 'Test',
						recordingTime: 600,
						videoFormat: HyperdeckConnection.VideoFormat.PAL,
					})
				}

				throw new Error('Unexpected command')
			})

			await device._queryRecordingTime()
			expect(sentCommands).toHaveLength(2)

			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.WARNING_MINOR,
				statusDetails: [
					{
						code: 'DEVICE_HYPERDECK_SLOT_NOT_MOUNTED',
						context: {
							deviceName: 'Hyperdeck',
							slot: 2,
						},
						message: 'Slot 2 is not mounted',
					},
				],
			})

			// Run with a short time left
			mockHandler.mockImplementation(async (command: HyperdeckConnection.Commands.AbstractCommand<any>) => {
				sentCommands.push(command)

				if (command instanceof HyperdeckConnection.Commands.SlotInfoCommand) {
					return literal<HyperdeckConnection.Commands.SlotInfoCommandResponse>({
						slotId: command.slotId ?? 999,
						status:
							command.slotId == 1
								? HyperdeckConnection.SlotStatus.MOUNTED
								: HyperdeckConnection.SlotStatus.EMPTY,
						volumeName: 'Test',
						recordingTime: 10,
						videoFormat: HyperdeckConnection.VideoFormat.PAL,
					})
				}

				throw new Error('Unexpected command')
			})

			await device._queryRecordingTime()
			expect(sentCommands).toHaveLength(4)

			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.WARNING_MAJOR,
				statusDetails: [
					{
						code: 'DEVICE_HYPERDECK_LOW_RECORDING_TIME',
						context: {
							deviceName: 'Hyperdeck',
							minutes: 0,
							seconds: 10,
						},
						message: 'Recording time left is less than 0 minutes and 10 seconds',
					},
					{
						code: 'DEVICE_HYPERDECK_SLOT_NOT_MOUNTED',
						context: {
							deviceName: 'Hyperdeck',
							slot: 2,
						},
						message: 'Slot 2 is not mounted',
					},
				],
			})

			// Run with empty drives
			mockHandler.mockImplementation(async (command: HyperdeckConnection.Commands.AbstractCommand<any>) => {
				sentCommands.push(command)

				if (command instanceof HyperdeckConnection.Commands.SlotInfoCommand) {
					return literal<HyperdeckConnection.Commands.SlotInfoCommandResponse>({
						slotId: command.slotId ?? 999,
						status:
							command.slotId == 1
								? HyperdeckConnection.SlotStatus.MOUNTED
								: HyperdeckConnection.SlotStatus.EMPTY,
						volumeName: 'Test',
						recordingTime: 0,
						videoFormat: HyperdeckConnection.VideoFormat.PAL,
					})
				}

				throw new Error('Unexpected command')
			})

			await device._queryRecordingTime()
			expect(sentCommands).toHaveLength(6)

			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HYPERDECK_LOW_RECORDING_TIME',
						context: {
							deviceName: 'Hyperdeck',
							minutes: 0,
							seconds: 0,
						},
						message: 'Recording time left is less than 0 minutes and 0 seconds',
					},
					{
						code: 'DEVICE_HYPERDECK_SLOT_NOT_MOUNTED',
						context: {
							deviceName: 'Hyperdeck',
							slot: 2,
						},
						message: 'Slot 2 is not mounted',
					},
				],
			})
		} finally {
			await device.terminate()
		}
	})

	describe('State on connect', () => {
		async function connectDevice(
			transport: Partial<HyperdeckConnection.Commands.TransportInfoCommandResponse> | Error,
			beforeConnect?: (device: HyperdeckDevice) => Promise<void>
		) {
			const context = getDeviceContext()
			const device = new HyperdeckDevice(context)

			const mockConnection = HyperdeckConnection.Hyperdeck.getMockInstances()[0]
			mockConnection.setMockCommandReceiver(async (command) => {
				if (command instanceof HyperdeckConnection.Commands.TransportInfoCommand) {
					if (transport instanceof Error) throw transport
					return transport
				}
				if (command instanceof HyperdeckConnection.Commands.DeviceInfoCommand) return { slots: 0 }
				return {}
			})

			try {
				await beforeConnect?.(device)
				await device.init({ host: '127.0.0.1' })
				await waitForConnection(device)

				expect(context.resetToState).toHaveBeenCalledTimes(1)
				return { context, device, state: context.resetToState.mock.calls[0][0] as HyperdeckDeviceState }
			} finally {
				await device.terminate()
			}
		}

		test('uses the state of the device', async () => {
			const { state } = await connectDevice({
				status: HyperdeckConnection.TransportStatus.PLAY,
				speed: 100,
				clipId: 3,
				loop: true,
				singleClip: false,
			})

			expect(state.transport).toEqual({
				status: 'play',
				speed: 100,
				clipId: 3,
				loop: true,
				singleClip: false,
			})
			expect(state.isUncontrolled).toBe(true)
		})

		test('ignores the clip when it is not playing', async () => {
			const { state } = await connectDevice({
				status: HyperdeckConnection.TransportStatus.STOPPED,
				clipId: 3,
			})

			expect(state.transport.clipId).toBeNull()
		})

		test('is controlled when we wanted something while disconnected', async () => {
			const { state } = await connectDevice(
				{ status: HyperdeckConnection.TransportStatus.RECORD },
				async (device) =>
					device.sendCommand({
						command: new HyperdeckConnection.Commands.StopCommand(),
						context: { oldState: undefined, newState: getDefaultHyperdeckState().transport },
						timelineObjId: '',
					})
			)

			expect(state.transport.status).toBe('record')
			expect(state.isUncontrolled).toBeFalsy()
		})

		test('falls back to the default state when the query fails', async () => {
			const { context, state } = await connectDevice(new Error('Mock failure'))

			expect(state).toEqual({ ...getDefaultHyperdeckState(), isUncontrolled: true })
			expect(context.logger.error).toHaveBeenCalledWith(
				'Hyperdeck failed to query current state',
				expect.any(Error)
			)
		})

		test('expects a recording that was already running to keep running', async () => {
			const { context, device, state } = await connectDevice({
				status: HyperdeckConnection.TransportStatus.RECORD,
			})
			context.connectionChanged.mockClear()

			const recordingState = getDefaultHyperdeckState()
			recordingState.transport.status = TransportStatus.RECORD
			recordingState.transport.recordFilename = 'abc'
			expect(device.diffStates(state, recordingState)).toHaveLength(0)

			expect(device['_expectedTransportStatus']).toBe('record')

			// The recording could have stopped already, so the status needs to be reported
			expect(context.connectionChanged).toHaveBeenCalledTimes(1)

			// But only when it changes
			device.diffStates(recordingState, recordingState)
			expect(context.connectionChanged).toHaveBeenCalledTimes(1)
		})
	})
})
