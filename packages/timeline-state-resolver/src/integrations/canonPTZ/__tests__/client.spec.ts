import { CanonPtzClient } from '../camera/client.js'
import { PowerMode, PowerModeQuery, RecallPresetCommand } from '../camera/commands/index.js'
import { XcError, type XcResponse, type XcTransport } from '../camera/protocol/index.js'

describe('CanonPtzClient', () => {
	const transport: jest.Mocked<XcTransport> = { send: jest.fn() }

	beforeEach(() => {
		transport.send.mockReset()
	})

	test('executeCommand sends the serialised request and returns the typed result', async () => {
		transport.send.mockResolvedValue({ 'f.standby': 'standby' })
		const client = new CanonPtzClient(transport)

		await expect(client.executeCommand(new PowerModeQuery())).resolves.toBe(PowerMode.Standby)
		expect(transport.send.mock.calls).toEqual([[{ endpoint: 'info.cgi', params: { item: 'f.standby' } }]])
	})

	test('executeCommand validates against the capabilities before sending', async () => {
		transport.send.mockImplementation(
			async (req): Promise<XcResponse> => (String(req.params.item).includes('p.count') ? { 'p.count': '10' } : {})
		)
		const client = new CanonPtzClient(transport)
		try {
			await client.init()
			transport.send.mockClear()

			await client.executeCommand(new RecallPresetCommand(3))
			expect(transport.send.mock.calls).toEqual([[{ endpoint: 'control.cgi', params: { p: 3 } }]])

			await expect(client.executeCommand(new RecallPresetCommand(11))).rejects.toBeInstanceOf(RangeError)
			expect(transport.send.mock.calls).toHaveLength(1) // nothing sent
			expect(client.connected).toBe(true)
		} finally {
			client.dispose()
		}
	})

	test('init loads capabilities and reports connected', async () => {
		transport.send.mockImplementation(
			async (req): Promise<XcResponse> =>
				String(req.params.item).includes('p.count') ? { 'p.count': '50' } : { 'f.standby': 'idle' }
		)
		const client = new CanonPtzClient(transport)
		try {
			await client.init()
			expect(client.connected).toBe(true)
			expect(client.capabilities.presetCount).toBe(50)
		} finally {
			client.dispose()
		}
	})

	test('a network error is rethrown and reported once as a disconnect with its reason', async () => {
		const networkError = new XcError('info.cgi', 0, 'request failed')
		transport.send.mockResolvedValue({ 'f.standby': 'idle' })
		const client = new CanonPtzClient(transport)
		const changes: Array<[boolean, Error | undefined]> = []
		client.on('connectionChanged', (connected, reason) => changes.push([connected, reason]))
		try {
			await client.init()
			expect(client.connected).toBe(true)

			transport.send.mockRejectedValue(networkError)
			await expect(client.ping()).rejects.toBe(networkError)
			await expect(client.ping()).rejects.toBe(networkError)
			expect(client.connected).toBe(false)
			expect(changes).toEqual([
				[true, undefined],
				[false, networkError],
			])
		} finally {
			client.dispose()
		}
	})

	describe('capabilities reload on reconnect', () => {
		const PROBE_INTERVAL = 10 * 1000

		/** Camera A (10 presets) is connected, then drops off the network and is replaced by camera B */
		async function connectThenDisconnect(camera: { presetCount: string; down: boolean; capabilitiesFail: boolean }) {
			transport.send.mockImplementation(async (req): Promise<XcResponse> => {
				if (camera.down) throw new XcError(req.endpoint, 0, 'request failed')
				if (String(req.params.item).includes('p.count')) {
					if (camera.capabilitiesFail) throw new XcError(req.endpoint, 200, 'Livescope status 301')
					return { 'p.count': camera.presetCount }
				}
				return { 'f.standby': 'idle' }
			})
			const client = new CanonPtzClient(transport)
			await client.init()
			expect(client.capabilities.presetCount).toBe(10)

			camera.down = true
			await jest.advanceTimersByTimeAsync(PROBE_INTERVAL)
			expect(client.connected).toBe(false)
			return client
		}

		beforeEach(() => jest.useFakeTimers())
		afterEach(() => jest.useRealTimers())

		test('a failed reload drops the previous camera capabilities, so validation falls back to defaults', async () => {
			const camera = { presetCount: '10', down: false, capabilitiesFail: false }
			const client = await connectThenDisconnect(camera)
			try {
				// The swapped-in camera is reachable, but its capabilities query fails
				camera.down = false
				camera.capabilitiesFail = true
				await jest.advanceTimersByTimeAsync(PROBE_INTERVAL)
				expect(client.capabilities).toEqual({})

				// Preset 50 is above the old camera's count but within the default (100), so it is sent
				transport.send.mockClear()
				await client.executeCommand(new RecallPresetCommand(50))
				expect(transport.send.mock.calls).toEqual([[{ endpoint: 'control.cgi', params: { p: 50 } }]])
			} finally {
				client.dispose()
			}
		})

		test('a successful reload validates against the newly reported count', async () => {
			const camera = { presetCount: '10', down: false, capabilitiesFail: false }
			const client = await connectThenDisconnect(camera)
			try {
				camera.down = false
				camera.presetCount = '20'
				await jest.advanceTimersByTimeAsync(PROBE_INTERVAL)
				expect(client.connected).toBe(true)
				expect(client.capabilities.presetCount).toBe(20)

				transport.send.mockClear()
				await client.executeCommand(new RecallPresetCommand(15))
				await expect(client.executeCommand(new RecallPresetCommand(21))).rejects.toBeInstanceOf(RangeError)
				expect(transport.send.mock.calls).toEqual([[{ endpoint: 'control.cgi', params: { p: 15 } }]])
			} finally {
				client.dispose()
			}
		})
	})

	test('a camera in standby on the first probe stays disconnected', async () => {
		transport.send.mockResolvedValue({ 'f.standby': 'standby' })
		const client = new CanonPtzClient(transport)
		const reasons: Array<Error | undefined> = []
		client.on('connectionChanged', (_connected, reason) => reasons.push(reason))
		try {
			await client.init()
			expect(client.connected).toBe(false)
			expect(reasons).toEqual([]) // was never connected, so no transition
		} finally {
			client.dispose()
		}
	})
})
