import { DeviceTimelineState } from 'timeline-state-resolver-api'
import {
	DeviceType,
	StatusCode,
	TimelineContentTypeWebSocketClient,
	TSRTimelineContent,
	WebsocketClientOptions,
} from 'timeline-state-resolver-types'
import { TimelineContentWebSocketClientAny } from 'timeline-state-resolver-types/src'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { MockedClass } from 'vitest'

import { MockTime } from '../../../__tests__/mockTime.js'
import { WebSocketConnection } from '../connection.js'
import { WebSocketClientDevice, WebSocketClientDeviceState, WebSocketCommand } from '../index.js'

// Mock the WebSocketConnection
vi.mock('../connection')

const MockWebSocketConnection = WebSocketConnection as MockedClass<typeof WebSocketConnection>
let deviceContext: any

describe('WebSocketClientDevice', () => {
	const mockTime = new MockTime()
	let device: WebSocketClientDevice

	beforeEach(async () => {
		vi.clearAllMocks()
		mockTime.init()

		// Create device context
		deviceContext = {
			getCurrentTime: mockTime.getCurrentTime,
			getTimeSinceStart: 0,
			logger: {
				info: vi.fn(),
				warn: vi.fn(),
				error: vi.fn(),
				debug: vi.fn(),
			},
			emit: vi.fn(),
			resetStateCheck: vi.fn(),
			timeTrace: vi.fn(),
			commandError: vi.fn(),
			resetToState: vi.fn(),
		}

		// Create mock options
		const options: WebsocketClientOptions = {
			webSocket: {
				uri: 'ws://localhost:8080',
				reconnectInterval: 5000,
			},
		}

		device = new WebSocketClientDevice(deviceContext)

		// Mock connection methods
		MockWebSocketConnection.prototype.connect.mockResolvedValue()
		MockWebSocketConnection.prototype.disconnect.mockResolvedValue()
		MockWebSocketConnection.prototype.connected.mockReturnValue(true)
		MockWebSocketConnection.prototype.sendWebSocketMessage.mockImplementation(() => undefined)

		// Initialize device
		await device.init(options)
	})

	afterEach(async () => {
		// Clean up to avoid race conditions
		try {
			await device.terminate()
		} catch (_e) {
			// Ignore termination errors during cleanup
		}
		vi.resetAllMocks()
	})

	describe('Connections', () => {
		test('init', async () => {
			const connectSpy = vi.spyOn(MockWebSocketConnection.prototype, 'connect')
			expect(connectSpy).toHaveBeenCalled()
		})

		test('terminate', async () => {
			// Create a separate instance for this test to avoid race conditions
			const terminateDevice = new WebSocketClientDevice(deviceContext)
			await terminateDevice.init({
				webSocket: {
					uri: 'ws://localhost:8080',
					reconnectInterval: 5000,
				},
			})

			const disConnectSpy = vi.spyOn(MockWebSocketConnection.prototype, 'disconnect')
			await terminateDevice.terminate()
			expect(disConnectSpy).toHaveBeenCalled()
		})

		test('connected', () => {
			expect(device.connected).toBe(true)

			MockWebSocketConnection.prototype.connected.mockReturnValue(false)
			expect(device.connected).toBe(false)
		})

		test('getStatus', () => {
			MockWebSocketConnection.prototype.connected.mockReturnValue(true)
			expect(device.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [],
			})

			//@ts-expect-error - is set to private
			MockWebSocketConnection.prototype.isWsConnected = true
			vi.spyOn(WebSocketConnection.prototype, 'connectionStatus').mockReturnValue({
				statusCode: StatusCode.GOOD,
				messages: ['WS Connected'],
			})

			//@ts-expect-error - is set to private
			MockWebSocketConnection.prototype.isWsConnected = false
			vi.spyOn(WebSocketConnection.prototype, 'connectionStatus').mockReturnValue({
				statusCode: StatusCode.BAD,
				messages: ['WS DisConnected'],
			})
		})
	})

	describe('Timeline', () => {
		test('convertTimelineStateToDeviceState', () => {
			const objs = createCommandObject('layer1', 'test ws message')
			const timelineState: DeviceTimelineState<TSRTimelineContent> = createTimelineState(objs)

			expect(device.convertTimelineStateToDeviceState(timelineState)).toEqual(objs)
		})

		test('diffStates with WebSocket message command', () => {
			const oldState = createDeviceState(createCommandObject('layer1', 'old ws state'))
			const newState = createDeviceState(createCommandObject('layer1', 'new test ws message state'))

			const commands = device.diffStates(oldState, newState)

			expect(commands).toHaveLength(1)
			expect(commands[0].command.type).toBe(TimelineContentTypeWebSocketClient.WEBSOCKET_MESSAGE)
			expect(commands[0].command.message).toBe('new test ws message state')
		})

		test('sendCommand with WebSocket message', async () => {
			const command: WebSocketCommand = {
				context: 'context',
				timelineObjId: 'obj1',
				command: {
					type: TimelineContentTypeWebSocketClient.WEBSOCKET_MESSAGE,
					message: 'test ws message',
				},
			}

			await device.sendCommand(command)

			const sendMessageSpy = vi.spyOn(MockWebSocketConnection.prototype, 'sendWebSocketMessage')
			expect(sendMessageSpy).toHaveBeenCalledWith('test ws message')
		})
	})
})

// Helper functions to create test objects:
function createTimelineState(
	objs: Record<string, { id: string; layer: string; content: TimelineContentWebSocketClientAny }>
): DeviceTimelineState<TSRTimelineContent> {
	return {
		time: 1000,
		objects: Object.values<any>(objs),
	}
}
function createDeviceState(
	objs: Record<string, { id: string; layer: string; content: TimelineContentWebSocketClientAny }>
): WebSocketClientDeviceState {
	return objs as any
}

function createCommandObject(
	layerId: string,
	message: string
): Record<string, { id: string; layer: string; content: TimelineContentWebSocketClientAny }> {
	return {
		[`tcp_${layerId}`]: {
			id: `tcp_${layerId}`,
			layer: `tcp_${layerId}`,
			content: {
				deviceType: DeviceType.WEBSOCKET_CLIENT,
				type: TimelineContentTypeWebSocketClient.WEBSOCKET_MESSAGE,
				message: message, // Changed from 'command' to 'message' to match the interface
			},
		},
	}
}
