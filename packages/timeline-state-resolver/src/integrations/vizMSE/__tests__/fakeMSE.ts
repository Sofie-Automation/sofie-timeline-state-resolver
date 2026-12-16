import * as http from 'node:http'
import * as net from 'node:net'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'

/*
 * Fakes of the MSE and the Viz Engine, which are the two things that this integration connects to.
 *
 * - The MSE (Media Sequencer Engine) is the server which controls the graphics. It stores an XML tree, which is read and
 *   modified with the "PepTalk" protocol over a websocket. Graphics are taken (put on air), continued and taken out with
 *   HTTP requests, which have the path of an element in that tree as their body.
 * - The Viz Engine renders the graphics. The MSE controls it, other than some optional commands which we send over TCP.
 *
 * These only implement what is used by the v-connection library, in the way that library expects it.
 */

export interface FakeMSEOptions {
	profile: string
	/** Shows, as `directory/name` -> id */
	shows: Record<string, string>
	/** Templates which exist in every show, with the names of their text fields */
	templates: Record<string, string[]>
	/** Viz engines, as channel name -> port */
	engines?: Record<string, number>
}

interface StoredPilotElement {
	vcpid: string
	channel: string | undefined
	loaded: boolean
}

export class FakeMSE {
	/** Every command which controls the graphics, with paths made readable. eg 'take pilot:1234' */
	public readonly commands: string[] = []
	/** The XML of each created internal element, by path */
	public readonly internalElements = new Map<string, string>()
	/** Each created pilot element, by name */
	public readonly pilotElements = new Map<string, StoredPilotElement>()

	public restPort = 0
	public wsPort = 0

	private readonly _initializedShows = new Set<string>()
	private _playlistExists = false
	private _nextRef = 0
	private _http: http.Server | undefined
	private _ws: WebSocketServer | undefined

	constructor(private readonly _options: FakeMSEOptions) {}

	/** Start listening. When started again, the same ports are used and the stored data is kept */
	async start(): Promise<void> {
		const httpServer = http.createServer((req, res) => {
			let body = ''
			req.on('data', (chunk) => (body += chunk))
			req.on('end', () => {
				res.statusCode = this._handleHttp(req.url ?? '', body) ? 200 : 404
				res.end()
			})
		})
		this._http = httpServer
		await new Promise<void>((resolve) => httpServer.listen(this.restPort, '127.0.0.1', resolve))
		this.restPort = (httpServer.address() as AddressInfo).port

		const ws = new WebSocketServer({ port: this.wsPort, host: '127.0.0.1' })
		this._ws = ws
		await new Promise<void>((resolve) => ws.once('listening', resolve))
		this.wsPort = (ws.address() as AddressInfo).port
		ws.on('connection', (socket) => {
			socket.on('message', (data) => this._handlePepTalk(socket, data as Buffer))
		})
	}

	async stop(): Promise<void> {
		for (const client of this._ws?.clients ?? []) client.terminate()
		await new Promise((resolve) => (this._ws ? this._ws.close(resolve) : resolve(null)))
		this._http?.closeAllConnections()
		await new Promise((resolve) => (this._http ? this._http.close(resolve) : resolve(null)))
	}

	private _handleHttp(url: string, path: string): boolean {
		const match = url.match(/^\/profiles\/([^/]+)\/(\w+)$/)
		if (match?.[1] !== this._options.profile) return false
		const command = match[2]

		const pilotElement = path.match(/^\/storage\/playlists\/{[^}]+}\/elements\/(.+)$/)
		if (pilotElement) {
			const element = this.pilotElements.get(decodeURIComponent(pilotElement[1]))
			if (!element) return false
			if (command === 'initialize') element.loaded = true
			this.commands.push(`${command} pilot:${element.vcpid}`)
			return true
		}

		const internalElement = path.match(/^\/storage\/shows\/{[^}]+}\/elements\/sofieInt_(.+)_.{28}$/)
		if (internalElement) {
			if (!this.internalElements.has(path)) return false
			this.commands.push(`${command} internal:${internalElement[1]}`)
			return true
		}

		const show = path.match(/^\/storage\/shows\/{([^}]+)}$/)
		if (show) {
			if (command === 'initialize') this._initializedShows.add(show[1])
			if (command === 'cleanup') this._initializedShows.delete(show[1])
			this.commands.push(`${command} show:${show[1]}`)
			return true
		}

		this.commands.push(`${command} playlist`)
		return true
	}

	private _handlePepTalk(socket: WebSocket, data: Buffer): void {
		const [id, command, ...args] = parsePepTalk(data)
		const ok = (body: string) => socket.send(`${id} ok {${Buffer.byteLength(body)}}${body}\r\n`)

		switch (command) {
			case 'protocol':
				socket.send(`${id} protocol peptalk noevents uri\r\n`)
				return
			case 'close':
				ok('')
				socket.close()
				return
			case 'get': {
				const xml = this._getXml(args[0])
				if (xml) {
					ok(xml)
				} else {
					socket.send(`${id} error inexistent {${Buffer.byteLength(args[0])}}${args[0]}\r\n`)
				}
				return
			}
			case 'insert':
				ok(this._insertXml(args[0], args[args.length - 1]))
				return
			case 'delete':
				this.internalElements.delete(args[0])
				this.pilotElements.delete(args[0].split('/').pop() ?? '')
				ok('')
				return
			case 'ensure-path':
			case 'replace':
				ok('')
				return
			default:
				socket.send(`${id} error syntax Unknown command ${command}\r\n`)
		}
	}

	private _getXml(path: string): string | undefined {
		if (path === '/') return '<entry name="/"/>'

		if (path === `/config/profiles/${this._options.profile}`) {
			const groups = Object.keys(this._options.engines ?? {}).map(
				(channel) =>
					`<entry name="${channel}"><entry name="program"><entry name="viz">engine_${channel}</entry></entry></entry>`
			)
			return `<entry name="${this._options.profile}"><entry name="execution_groups">${groups.join('')}</entry></entry>`
		}
		if (path === '/scheduler') {
			const handlers = Object.entries<number>(this._options.engines ?? {}).map(
				([channel, port]) =>
					`<handler type="viz" name="engine_${channel}"><entry name="renderer"><entry name="127.0.0.1:${port}"/></entry></handler>`
			)
			return `<scheduler>${handlers.join('')}</scheduler>`
		}
		if (path === '/directory/shows') {
			const shows = Object.entries<string>(this._options.shows).map(([showPath, id]) => {
				const [directory, name] = showPath.split('/')
				return `<entry name="${directory}"><ref name="${name}.show">/storage/shows/{${id}}</ref></entry>`
			})
			return `<entry name="shows">${shows.join('')}</entry>`
		}
		if (path === '/directory/playlists/') return '<entry name="playlists"/>'

		if (path.match(/^\/storage\/playlists\/{[^}]+}$/)) {
			if (!this._playlistExists) return undefined
			return `<playlist name="playlist" profile="/config/profiles/${this._options.profile}"><entry name="meta"/></playlist>`
		}
		if (path.match(/^\/storage\/playlists\/{[^}]+}\/elements$/)) {
			const refs = Array.from(this.pilotElements.entries()).map(([name, element]) => {
				const loaded = element.loaded ? '1.00' : '0.00'
				const channel = element.channel ? ` viz_program="${element.channel}"` : ''
				return `<ref name="${name}" available="${loaded}" loaded="${loaded}"${channel}>/external/pilotdb/elements/${element.vcpid}</ref>`
			})
			return `<elements>${refs.join('')}</elements>`
		}

		const template = path.match(/^\/storage\/shows\/{[^}]+}\/mastertemplates\/(.+)$/)
		if (template) {
			const fields = this._options.templates[template[1]]
			if (!fields) return undefined
			const model = `<model><schema>${fields.map((name) => `<fielddef name="${name}"/>`).join('')}</schema></model>`
			return `<mastertemplate name="${template[1]}"><entry name="model_xml">${escapeXml(model)}</entry></mastertemplate>`
		}

		const internalElement = path.match(/^\/storage\/shows\/{([^}]+)}\/elements\/.+$/)
		if (internalElement) {
			const loaded = this._initializedShows.has(internalElement[1]) ? '1.00' : '0.00'
			return this.internalElements.get(path)?.replace('<element ', `<element loaded="${loaded}" `)
		}
		return undefined
	}

	/** Returns the path of the inserted element */
	private _insertXml(path: string, xml: string): string {
		if (path.match(/^\/storage\/playlists\/{[^}]+}\/elements\/$/)) {
			const name = this._nextRef === 0 ? 'ref' : `ref#${this._nextRef}`
			this._nextRef++
			this.pilotElements.set(name, {
				vcpid: xml.match(/elements\/(\d+)</)?.[1] ?? '',
				channel: xml.match(/viz_program="([^"]+)"/)?.[1],
				loaded: false,
			})
			return path + name
		}
		if (path.match(/^\/storage\/playlists\/{[^}]+}$/)) this._playlistExists = true
		if (path.match(/^\/storage\/shows\/{[^}]+}\/elements\/.+$/)) this.internalElements.set(path, xml)
		return path
	}
}

/** Split a message into its arguments. An argument is either a single word, or `{n}` followed by n bytes of anything */
function parsePepTalk(data: Buffer): string[] {
	const args: string[] = []
	let i = 0
	while (i < data.length) {
		const rest = data.subarray(i).toString('latin1')
		const length = rest.match(/^{(\d+)}/)
		if (length) {
			const start = i + length[0].length
			i = start + Number(length[1])
			args.push(data.subarray(start, i).toString('utf8'))
		} else {
			const word = rest.match(/^\S*/)?.[0] ?? ''
			args.push(word)
			i += word.length
		}
		// Skip the separator
		while (i < data.length && /\s/.test(String.fromCharCode(data[i]))) i++
	}
	return args
}

function escapeXml(str: string): string {
	return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export class FakeVizEngine {
	/** Every command which has been received */
	public readonly commands: string[] = []
	public port = 0

	private _server: net.Server | undefined

	async start(): Promise<void> {
		const server = net.createServer((socket) => {
			let buffer = ''
			socket.on('error', () => null)
			socket.on('data', (data) => {
				buffer += data.toString()
				const messages = buffer.split('\0')
				buffer = messages.pop() ?? ''
				for (const message of messages) {
					const id = message.split(' ')[0]
					this.commands.push(message.slice(id.length + 1))
					socket.write(`${id} 1\0`)
				}
			})
		})
		this._server = server
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
		this.port = (server.address() as AddressInfo).port
	}

	async stop(): Promise<void> {
		await new Promise((resolve) => (this._server ? this._server.close(resolve) : resolve(null)))
	}
}
