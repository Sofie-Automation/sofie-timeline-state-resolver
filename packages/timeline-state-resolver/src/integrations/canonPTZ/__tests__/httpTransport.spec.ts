import { XcError, XcHttpTransport, type XcRequest } from '../camera/protocol/index.js'

const REQUEST: XcRequest = { endpoint: 'info.cgi', params: { item: 'f.standby' } }

function stubFetch(headers: Record<string, string>): void {
	jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('f.standby:=idle', { headers }))
}

describe('XcHttpTransport', () => {
	afterEach(() => {
		jest.restoreAllMocks()
	})

	test('resolves with the parsed body when the Livescope status is 0', async () => {
		stubFetch({ 'Livescope-Status': '0' })
		const transport = XcHttpTransport.fromConfig({ host: 'camera' })

		await expect(transport.send(REQUEST)).resolves.toEqual({ 'f.standby': 'idle' })
	})

	test('rejects an HTTP 200 response without a Livescope-Status header', async () => {
		stubFetch({})
		const transport = XcHttpTransport.fromConfig({ host: 'camera' })

		const error = await transport.send(REQUEST).catch((e: unknown) => e)
		expect(error).toBeInstanceOf(XcError)
		expect(error).toMatchObject({
			httpStatus: 200,
			message: 'info.cgi: Missing Livescope-Status header (HTTP 200)',
		})
	})
})
