import { StatusCode } from 'timeline-state-resolver-types'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import WebSocket from '../../../__mocks__/ws.js'
import { MockTime } from '../../../__tests__/mockTime.js'
import { literal } from '../../../lib.js'
import { StatusCode as ChefStatusCode, SendWSMessageAny, SendWSMessageType } from '../api.js'
import { SofieChefDevice } from '../index.js'

describe('SofieChef', () => {
	vi.mock('ws', () => WebSocket)
	const mockTime = new MockTime()
	beforeEach(() => {
		mockTime.init()

		WebSocket.clearMockInstances()
	})

	test('Status & reconnection', async () => {
		WebSocket.mockConstructor((ws: WebSocket) => {
			// @ts-ignore mock
			// ws.mockReplyFunction((message) => {
			// 	return Buffer.from('')
			// })

			setImmediate(() => {
				ws.mockSetConnected(true)

				setImmediate(() => {
					// Chef reports Good status upon connection:
					ws.mockSendMessage(
						JSON.stringify(
							literal<SendWSMessageAny>({
								type: SendWSMessageType.STATUS,
								status: {
									app: {
										statusCode: ChefStatusCode.GOOD,
										message: '',
									},
									windows: {
										'5': {
											statusCode: ChefStatusCode.GOOD,
											message: '',
										},
									},
								},
							})
						)
					)
				})
			})
		})

		const device = new SofieChefDevice(getDeviceContext())
		await device.init({
			address: 'ws://127.0.0.1',
		})

		const wsInstances = WebSocket.getMockInstances()
		expect(wsInstances).toHaveLength(1)
		const wsInstance = wsInstances[0]

		await mockTime.advanceTimeTicks(100)

		expect(device.getStatus()).toMatchObject({
			statusCode: StatusCode.GOOD,
		})

		// Chef reports that there is a problem with a window:
		wsInstance.mockSendMessage(
			JSON.stringify(
				literal<SendWSMessageAny>({
					type: SendWSMessageType.STATUS,
					status: {
						app: {
							statusCode: ChefStatusCode.GOOD,
							message: '',
						},
						windows: {
							'5': {
								statusCode: ChefStatusCode.ERROR,
								message: 'whoopsie',
							},
						},
					},
				})
			)
		)

		await mockTime.advanceTimeTicks(100)

		expect(device.getStatus()).toMatchObject({
			statusCode: StatusCode.BAD,
			statusDetails: [{ message: 'Window 5: whoopsie' }],
		})

		// Simulate loss-of-connection:
		wsInstance.mockSetConnected(false)

		await mockTime.advanceTimeTicks(100)

		expect(device.getStatus()).toMatchObject({
			statusCode: StatusCode.BAD,
			statusDetails: [{ message: 'Not connected' }],
		})

		// Simulate that connection is back:
		wsInstance.mockSetConnected(true)

		await mockTime.advanceTimeTicks(5000)

		expect(device.getStatus()).toMatchObject({
			statusCode: StatusCode.GOOD,
			statusDetails: [],
		})
	})
})
