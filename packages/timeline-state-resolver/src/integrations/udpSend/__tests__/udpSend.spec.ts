import { DeviceType, TimelineContentUDPSendAny } from 'timeline-state-resolver-types'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import { Socket as SocketMock } from '../../../__mocks__/node_dgram.js'
import { literal } from '../../../lib.js'
import { UdpSendDevice, UdpSendDeviceState } from '../index.js'

vi.mock('node:dgram', () => {
	return jest.requireActual('../../../__mocks__/node_dgram.js')
})

async function sleep(duration: number) {
	return new Promise((resolve) => {
		setTimeout(resolve, duration)
	})
}

async function getInitializedUdpDevice() {
	const dev = new UdpSendDevice(getDeviceContext())
	await dev.init({
		host: '192.168.0.254',
		port: 1234,
	})
	await sleep(10)
	return dev
}

describe('UDP-Send', () => {
	const onSocketCreate = vi.fn()
	const onConnection = vi.fn()
	const onSocketClose = vi.fn()
	const onSocketSend = vi.fn()
	const onConnectionChanged = vi.fn()

	function setupSocketMock() {
		SocketMock.mockOnNextSocket((socket: any) => {
			onSocketCreate()

			socket.onConnect = onConnection
			socket.onSend = onSocketSend
			socket.onClose = onSocketClose
		})
	}
	beforeEach(() => {
		setupSocketMock()
	})
	afterEach(() => {
		const sockets = SocketMock.openSockets()
		// Destroy any lingering sockets, to prevent a failing test from affecting other tests:
		sockets.forEach((s) => s.destroy())

		SocketMock.clearMockOnNextSocket()
		onSocketCreate.mockClear()
		onConnection.mockClear()
		onSocketClose.mockClear()
		onSocketSend.mockClear()
		onConnectionChanged.mockClear()

		// Just a check to ensure that the unit tests cleaned up the socket after themselves:
		// eslint-disable-next-line vitest/no-standalone-expect
		expect(sockets).toHaveLength(0)
	})

	describe('diffState', () => {
		test('From undefined', async () => {
			const device = await getInitializedUdpDevice()
			const commands = device.diffStates(undefined, createTimelineState({}))
			expect(commands).toEqual([])
			await device.terminate()
		})
		test('Empty states', async () => {
			const device = await getInitializedUdpDevice()
			const commands = device.diffStates(createTimelineState({}), createTimelineState({}))
			expect(commands).toEqual([])
			await device.terminate()
		})
		test('New command', async () => {
			const device = await getInitializedUdpDevice()

			const content = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'hello world',
			})
			const commands = device.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content,
					},
				})
			)
			expect(commands).toEqual([
				{
					timelineObjId: 'obj0',
					context: `added: obj0`,
					command: {
						commandName: 'added',
						content,
						layer: 'layer0',
					},
				},
			])
			await device.terminate()
		})

		test('Changed command', async () => {
			const device = await getInitializedUdpDevice()

			const content0 = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'hello world',
			})
			const content1 = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'goodbye world',
			})
			const commands = device.diffStates(
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content: content0,
					},
				}),
				createTimelineState({
					layer0: {
						id: 'obj1',
						layer: 'layer0',
						content: content1,
					},
				})
			)
			expect(commands).toEqual([
				{
					timelineObjId: 'obj1',
					context: `changed: obj1`,
					command: {
						commandName: 'changed',
						content: {
							...content1,
						},
						layer: 'layer0',
					},
				},
			])
			await device.terminate()
		})

		test('Removed command', async () => {
			const device = await getInitializedUdpDevice()

			const content = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'hello world',
			})
			const commands = device.diffStates(
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content,
					},
				}),
				createTimelineState({})
			)
			expect(commands).toEqual([
				{
					timelineObjId: 'obj0',
					context: `removed: obj0`,
					command: {
						commandName: 'removed',
						content,
						layer: 'layer0',
					},
				},
			])
			await device.terminate()
		})
	})
	describe('Socket setup', () => {
		test('Initialize', async () => {
			const device = await getInitializedUdpDevice()

			// UDP is connectionless, so connected is always true when initialized
			expect(device.connected).toBe(true)
			expect(onSocketCreate).toHaveBeenCalledTimes(1)
			expect(onConnection).toHaveBeenCalledTimes(1)
			expect(SocketMock.openSockets()).toHaveLength(1)
			expect(onSocketClose).toHaveBeenCalledTimes(0)
			expect(onSocketSend).toHaveBeenCalledTimes(0)

			await device.terminate()
		})
		test('Terminate', async () => {
			const device = await getInitializedUdpDevice()
			await device.terminate()

			expect(device.connected).toBe(false)

			// After termination, socket should be closed
			expect(SocketMock.openSockets()).toHaveLength(0)
			expect(onSocketClose).toHaveBeenCalledTimes(1)
		})
	})
	describe('sendCommand', () => {
		test('Send message', async () => {
			const device = await getInitializedUdpDevice()

			const content = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'hello world',
			})
			const commands = device.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content,
					},
				})
			)

			expect(commands).toHaveLength(1)
			await device.sendCommand(commands[0])

			expect(onSocketCreate).toHaveBeenCalledTimes(1)
			expect(SocketMock.openSockets()).toHaveLength(1)
			expect(onConnection).toHaveBeenCalledTimes(1)

			expect(onSocketSend).toHaveBeenCalledTimes(1)
			expect(onSocketSend.mock.calls[0][0]).toEqual(Buffer.from('hello world'))

			await device.terminate()
		})

		test('Send multiple messages', async () => {
			const device = await getInitializedUdpDevice()

			const content1 = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'message 1',
			})
			const content2 = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'message 2',
			})

			const commands = device.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content: content1,
					},
					layer1: {
						id: 'obj1',
						layer: 'layer1',
						content: content2,
					},
				})
			)

			expect(commands).toHaveLength(2)
			await device.sendCommand(commands[0])
			await device.sendCommand(commands[1])

			expect(onSocketSend).toHaveBeenCalledTimes(2)
			expect(onSocketSend.mock.calls[0][0]).toEqual(Buffer.from('message 1'))
			expect(onSocketSend.mock.calls[1][0]).toEqual(Buffer.from('message 2'))

			await device.terminate()
		})

		test('Temporal priority sorting', async () => {
			const device = await getInitializedUdpDevice()

			const content1 = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'low priority',
				temporalPriority: 10,
			})
			const content2 = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'high priority',
				temporalPriority: 1,
			})

			const commands = device.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: {
						id: 'obj0',
						layer: 'layer0',
						content: content1,
					},
					layer1: {
						id: 'obj1',
						layer: 'layer1',
						content: content2,
					},
				})
			)

			// High priority (lower number) should come first
			expect(commands).toHaveLength(2)
			expect(commands[0].command.content.temporalPriority).toBe(1)
			expect(commands[1].command.content.temporalPriority).toBe(10)

			await device.terminate()
		})
	})

	describe('Buffer encoding', () => {
		test('Default encoding (utf8)', async () => {
			const device = await getInitializedUdpDevice()

			const content = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'test message',
			})
			const commands = device.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: { id: 'obj0', layer: 'layer0', content },
				})
			)

			await device.sendCommand(commands[0])

			expect(onSocketSend).toHaveBeenCalledTimes(1)
			expect(onSocketSend.mock.calls[0][0]).toEqual(Buffer.from('test message', 'utf8'))

			await device.terminate()
		})

		test('ASCII encoding', async () => {
			const dev = new UdpSendDevice(getDeviceContext())
			await dev.init({
				host: '192.168.0.254',
				port: 1234,
				bufferEncoding: 'ascii',
			})
			await sleep(10)

			const content = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: 'test',
			})
			const commands = dev.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: { id: 'obj0', layer: 'layer0', content },
				})
			)

			await dev.sendCommand(commands[0])

			expect(onSocketSend.mock.calls[0][0]).toEqual(Buffer.from('test', 'ascii'))

			await dev.terminate()
		})

		test('Hex encoding', async () => {
			const dev = new UdpSendDevice(getDeviceContext())
			await dev.init({
				host: '192.168.0.254',
				port: 1234,
				bufferEncoding: 'hex',
			})
			await sleep(10)

			const content = literal<TimelineContentUDPSendAny>({
				...DEFAULT_TL_CONTENT,
				message: '48656c6c6f', // "Hello" in hex
			})
			const commands = dev.diffStates(
				createTimelineState({}),
				createTimelineState({
					layer0: { id: 'obj0', layer: 'layer0', content },
				})
			)

			await dev.sendCommand(commands[0])

			expect(onSocketSend.mock.calls[0][0]).toEqual(Buffer.from('48656c6c6f', 'hex'))

			await dev.terminate()
		})
	})

	describe('Error handling', () => {
		test('ECONNREFUSED is ignored', async () => {
			const device = await getInitializedUdpDevice()

			// Simulate ECONNREFUSED error from the socket
			const sockets = SocketMock.openSockets()
			expect(sockets).toHaveLength(1)

			const error = new Error('recvmsg ECONNREFUSED') as NodeJS.ErrnoException
			error.code = 'ECONNREFUSED'

			// Should not throw or cause any issues
			sockets[0].emit('error', error)

			// Device should still be usable
			expect(device.connected).toBe(true)

			await device.terminate()
		})

		test('Other errors are reported', async () => {
			const device = await getInitializedUdpDevice()
			const errorHandler = vi.fn()
			device['context'].logger.error = errorHandler

			const sockets = SocketMock.openSockets()
			expect(sockets).toHaveLength(1)

			const error = new Error('Some other error') as NodeJS.ErrnoException
			error.code = 'EOTHER'

			sockets[0].emit('error', error)

			// Error should be logged
			expect(errorHandler).toHaveBeenCalledWith('UDP socket error', error)

			await device.terminate()
		})
	})
})
function createTimelineState(
	objs: Record<string, { id: string; layer: string; content: TimelineContentUDPSendAny }>
): UdpSendDeviceState {
	return objs as any
}
const DEFAULT_TL_CONTENT: {
	deviceType: DeviceType.UDP_SEND
} = {
	deviceType: DeviceType.UDP_SEND,
}
