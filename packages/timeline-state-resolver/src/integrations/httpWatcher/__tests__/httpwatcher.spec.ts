import { HttpMethod, HttpWatcherOptions, StatusCode } from 'timeline-state-resolver-types'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import { MockTime } from '../../../__tests__/mockTime.js'
import { HTTPWatcherDevice } from '../index.js'

const MOCKED_SOCKET_GET = vi.fn()
const MOCKED_SOCKET_POST = vi.fn()
const MOCKED_SOCKET_PUT = vi.fn()
const MOCKED_SOCKET_DELETE = vi.fn()

// The mocks are accessed lazily, as this gets hoisted above the definitions of them
vi.mock('got', () => {
	return {
		default: {
			get: (...args: any[]) => MOCKED_SOCKET_GET(...args),
			post: (...args: any[]) => MOCKED_SOCKET_POST(...args),
			put: (...args: any[]) => MOCKED_SOCKET_PUT(...args),
			delete: (...args: any[]) => MOCKED_SOCKET_DELETE(...args),
		},
	}
})

async function getInitialisedDevice(options: HttpWatcherOptions) {
	const dev = new HTTPWatcherDevice(getDeviceContext())
	await dev.init(options)
	return dev
}

describe('HTTP-Watcher', () => {
	const mockTime = new MockTime()

	const goodStatusCode = 200
	const goodBody = 'this is my keyword and its really nice'

	beforeAll(() => {
		Date.now = vi.fn(() => {
			return mockTime.getCurrentTime()
		})
	})
	beforeEach(() => {
		mockTime.init()
		MOCKED_SOCKET_GET.mockClear()
		MOCKED_SOCKET_POST.mockClear()
		MOCKED_SOCKET_PUT.mockClear()
		MOCKED_SOCKET_DELETE.mockClear()

		MOCKED_SOCKET_GET.mockResolvedValue({ statusCode: goodStatusCode, body: goodBody })
	})

	afterEach(() => {
		vi.clearAllTimers()
	})

	test('Good reply, turns bad, then good again', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost:1234',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice).toBeTruthy()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: 500, body: goodBody })
			await mockTime.advanceTimeTicks(10100)
			expect(httpDevice.getStatus()).toMatchObject({
				statusCode: StatusCode.BAD,
				statusDetails: [{ message: expect.stringMatching(/status code/i) }],
			})

			await mockTime.advanceTimeTicks(10100)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: goodStatusCode, body: 'sorry not sorry' })
			await mockTime.advanceTimeTicks(10100)
			expect(httpDevice.getStatus()).toMatchObject({
				statusCode: StatusCode.BAD,
				statusDetails: [{ message: expect.stringMatching(/keyword/i) }],
			})

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: goodStatusCode, body: 'heres my keyword again' })
			await mockTime.advanceTimeTicks(10100)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
	test('Only check keyword', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: HttpMethod.GET,
			// expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice).toBeTruthy()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: 500, body: goodBody })
			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: goodStatusCode, body: 'sorry not sorry' })
			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toMatchObject({
				statusCode: StatusCode.BAD,
				statusDetails: [{ message: expect.stringMatching(/keyword/i) }],
			})

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: goodStatusCode, body: 'heres my keyword again' })
			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
	test('Only check response code', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			// keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice).toBeTruthy()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: 500, body: goodBody })
			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toMatchObject({
				statusCode: StatusCode.BAD,
				statusDetails: [{ message: expect.stringMatching(/status code/i) }],
			})

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: goodStatusCode, body: 'sorry not sorry' })
			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })

			MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: goodStatusCode, body: 'heres my keyword again' })
			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(1)
			MOCKED_SOCKET_GET.mockClear()
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})

	test('Successful GET returns GOOD state', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
	test('Un-Successful get returns BAD state', async () => {
		MOCKED_SOCKET_GET.mockRejectedValueOnce(new Error('Bad Gateway'))
		MOCKED_SOCKET_GET.mockRejectedValueOnce(new Error('Bad Gateway'))

		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HTTPWATCHER_REQUEST_ERROR',
						context: {
							error: 'Error: Bad Gateway',
							uri: 'http://localhost',
						},
						message: 'Error: Bad Gateway',
					},
				],
			})
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})

	test('Un-Successful get, bad keyword, returns BAD state', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			keyword: 'bad keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HTTPWATCHER_KEYWORD_NOT_FOUND',
						context: {
							body: 'this is my keyword and its really nice',
							keyword: 'bad keyword',
							statusCode: 200,
							uri: 'http://localhost',
						},
						message: 'Expected keyword "bad keyword" not found',
					},
				],
			})
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})

	test('Un-Successful get, wrong status code, returns BAD state', async () => {
		MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: 201, body: '' })
		MOCKED_SOCKET_GET.mockResolvedValueOnce({ statusCode: 201, body: '' })

		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost:1234',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({
				statusCode: StatusCode.BAD,
				statusDetails: [
					{
						code: 'DEVICE_HTTPWATCHER_UNEXPECTED_STATUS_CODE',
						context: {
							actual: 201,
							body: '',
							expected: 200,
							headers: undefined,
							uri: 'http://localhost:1234',
						},
						message: 'Expected status code 200, got 201',
					},
				],
			})
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
	test('Successful http POST returns GOOD state', async () => {
		MOCKED_SOCKET_POST.mockResolvedValue({ statusCode: 200, body: 'my keyword2' })

		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost:1234',
			httpMethod: HttpMethod.POST,
			expectedHttpResponse: 200,
			keyword: 'my keyword2',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10000)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(0)
			expect(MOCKED_SOCKET_POST).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
	test('"jibberish" http method defaults to GET and returns GOOD state', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: 'jibberish' as any,
			expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
	test('Send headers with request', async () => {
		const httpDevice = await getInitialisedDevice({
			uri: 'http://localhost',
			httpMethod: HttpMethod.GET,
			expectedHttpResponse: 200,
			keyword: 'my keyword',
			interval: 10 * 1000,
			headers: {
				myHeader: 'myValue',
			},
		})

		try {
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.UNKNOWN, statusDetails: [] })

			await mockTime.advanceTimeTicks(10100)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledTimes(2)
			expect(MOCKED_SOCKET_GET).toHaveBeenCalledWith('http://localhost', {
				headers: {
					myHeader: 'myValue',
				},
			})
			expect(httpDevice.getStatus()).toEqual({ statusCode: StatusCode.GOOD, statusDetails: [] })
		} finally {
			await httpDevice.terminate()
			vi.clearAllTimers()
		}
	})
})
