/**
 * HTTP implementation of `XcTransport`: sends requests one at a time and maps
 * HTTP / Livescope failures to `XcError`. Request encoding and response parsing live in `requests.ts` and `responses.ts`.
 */
import { EventEmitter } from 'node:events'
import { noop } from '../../../../lib.js'
import { LivescopeStatus, XcError, LIVESCOPE_MESSAGES } from './errors.js'
import type { XcTransport } from './transport.js'
import type { XcRequest, XcResponse } from './types.js'
import { encodeParams } from './requests.js'
import { parseXcResponse } from './responses.js'

const REQUEST_TIMEOUT = 5 * 1000
const BASE_PATH = '/-wvhttp-01-/'

/** Where and how to reach the camera */
export interface XcHttpConfig {
	host: string
	port?: number
	https?: boolean
	username?: string
	password?: string
	/** Allow sending Basic credentials over plain HTTP, where they travel unencrypted. Default `false` */
	allowInsecureAuth?: boolean
}

interface XcHttpTransportEvents {
	debug: [...args: unknown[]]
	/** A request failed: network error or HTTP error status. Livescope (protocol) errors are only rejected. */
	error: [error: XcError]
}

/**
 * HTTP transport for the sessionless XC protocol (§3.1). Executes requests one at a time:
 * the protocol does not support pipelining (§3.1.3.2).
 */
export class XcHttpTransport extends EventEmitter<XcHttpTransportEvents> implements XcTransport {
	/** The promise for the last request in line */
	private _queue: Promise<unknown> = Promise.resolve()
	private _disposed = false
	/** Aborts in-flight requests on dispose */
	private readonly _abortCtrl = new AbortController()

	constructor(
		private readonly _baseUrl: string,
		private readonly _headers: Record<string, string> = {}
	) {
		super()
	}

	static fromConfig(config: XcHttpConfig): XcHttpTransport {
		const protocol = config.https ? 'https' : 'http'
		const port = config.port ? `:${config.port}` : ''
		const headers: Record<string, string> = {}

		if (config.username) {
			// Basic auth is only base64-encoded: over plain HTTP anyone on the network can read the password
			if (!config.https && !config.allowInsecureAuth) {
				throw new Error(
					'Refusing to send credentials over plain HTTP: enable `https`, or set `allowInsecureAuth` to send them unencrypted'
				)
			}
			const credentials = Buffer.from(`${config.username}:${config.password ?? ''}`).toString('base64')
			headers.Authorization = `Basic ${credentials}`
		}

		return new XcHttpTransport(`${protocol}://${config.host}${port}${BASE_PATH}`, headers)
	}

	/**
	 * Sends a request to the camera. The camera can only handle one request at a time,
	 * so requests wait in line and run in the order `send()` was called.
	 */
	async send(request: XcRequest): Promise<XcResponse> {
		if (this._disposed) throw new Error('Transport has been disposed')

		// Chain onto the last request in line, so this one only starts once every earlier request has finished.
		const result = this._queue.then(async () => this._execute(request))

		// This request is now the last in line. Swallow its error here, so a failed request
		// doesn't stop the next ones from running. The caller still gets the error through `result`.
		this._queue = result.catch(noop)

		return result
	}

	dispose(): void {
		this._disposed = true
		this._abortCtrl.abort()
	}

	private _buildUrl({ endpoint, params }: XcRequest): string {
		const query = encodeParams(params)
		return query ? `${this._baseUrl}${endpoint}?${query}` : `${this._baseUrl}${endpoint}`
	}

	private async _execute(request: XcRequest): Promise<XcResponse> {
		const url = this._buildUrl(request)
		this.emit('debug', 'Command sent', url)

		const { response, body } = await this._fetch(url, request.endpoint)

		if (!response.ok) {
			const error = new XcError(request.endpoint, response.status, response.statusText || 'HTTP error')
			this.emit('error', error)
			throw error
		}

		// Protocol errors come with HTTP 200 and a non-zero Livescope status.
		// Only an explicit 0 is a success: a response without the header is rejected too.
		const header = response.headers.get('livescope-status')

		if (header === null) {
			throw new XcError(request.endpoint, response.status, 'Missing Livescope-Status header')
		}
		const livescope = Number.parseInt(header ?? '-1', 10)
		if (livescope !== (LivescopeStatus.OK as number)) {
			const reason = LIVESCOPE_MESSAGES[livescope] ?? 'Unknown livescope status'
			throw new XcError(request.endpoint, response.status, `${reason}, Livescope status ${livescope}`)
		}

		return parseXcResponse(body)
	}

	/**
	 * Fetches the URL and reads the whole body. Any failure before the body is complete (connection error,
	 * timeout, abort, reset while streaming) rejects with a network `XcError` (httpStatus 0).
	 */
	private async _fetch(url: string, endpoint: XcRequest['endpoint']): Promise<{ response: Response; body: string }> {
		try {
			const signal = AbortSignal.any([this._abortCtrl.signal, AbortSignal.timeout(REQUEST_TIMEOUT)])
			const response = await fetch(url, { headers: this._headers, signal })
			const body = await response.text()
			return { response, body }
		} catch (cause) {
			const reason = cause instanceof Error ? cause.message : String(cause)
			const error = new XcError(endpoint, 0, `request failed: ${reason}`, { cause })
			this.emit('error', error)
			throw error
		}
	}
}
