import { CanonPtzClient } from '../camera/client.js'
import { PowerMode, PowerModeQuery, RecallPresetCommand } from '../camera/commands/index.js'
import { XcError, type XcRequest, type XcResponse, type XcTransport } from '../camera/protocol/index.js'

class FakeTransport implements XcTransport {
	readonly requests: XcRequest[] = []
	constructor(private readonly handler: (request: XcRequest) => XcResponse | Promise<XcResponse>) {}
	async send(request: XcRequest): Promise<XcResponse> {
		this.requests.push(request)
		return this.handler(request)
	}
}

describe('CanonPtzClient', () => {
	test('executeCommand sends the serialised request and returns the typed result', async () => {
		const transport = new FakeTransport(() => ({ 'f.standby': 'standby' }))
		const client = new CanonPtzClient(transport)

		await expect(client.executeCommand(new PowerModeQuery())).resolves.toBe(PowerMode.Standby)
		expect(transport.requests).toEqual([{ endpoint: 'info.cgi', params: { item: 'f.standby' } }])
	})

	test('executeCommand validates against the capabilities before sending', async () => {
		const transport = new FakeTransport(
			(req): XcResponse => (String(req.params.item).includes('p.count') ? { 'p.count': '10' } : {})
		)
		const client = new CanonPtzClient(transport)
		try {
			await client.init()
			transport.requests.length = 0

			await client.executeCommand(new RecallPresetCommand(3))
			expect(transport.requests).toEqual([{ endpoint: 'control.cgi', params: { p: 3 } }])

			await expect(client.executeCommand(new RecallPresetCommand(11))).rejects.toBeInstanceOf(RangeError)
			expect(transport.requests).toHaveLength(1) // nothing sent
			expect(client.connected).toBe(true)
		} finally {
			client.dispose()
		}
	})

	test('init loads capabilities and reports connected', async () => {
		const transport = new FakeTransport(
			(req): XcResponse => (String(req.params.item).includes('p.count') ? { 'p.count': '50' } : { 'f.standby': 'idle' })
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
		let fail = false
		const networkError = new XcError('info.cgi', 0, 'request failed')
		const transport = new FakeTransport(() => {
			if (fail) throw networkError
			return { 'f.standby': 'idle' }
		})
		const client = new CanonPtzClient(transport)
		const changes: Array<[boolean, Error | undefined]> = []
		client.on('connectionChanged', (connected, reason) => changes.push([connected, reason]))
		try {
			await client.init()
			expect(client.connected).toBe(true)

			fail = true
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

	test('a camera in standby on the first probe stays disconnected', async () => {
		const transport = new FakeTransport(() => ({ 'f.standby': 'standby' }))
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
