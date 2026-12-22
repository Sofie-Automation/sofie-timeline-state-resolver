import { EventEmitter } from 'node:events'
import { SlowReportOptions } from 'timeline-state-resolver-types'
import type { SlowSentCommandInfo, SlowFulfilledCommandInfo, CommandReport } from 'timeline-state-resolver-api'

export type { SlowSentCommandInfo, SlowFulfilledCommandInfo, CommandReport }

export type DoOrderFunction<TArgs extends any[] = any[]> = (...args: TArgs) => void | Promise<void>
/** @deprecated use DoOrderFunction<[]> */
export type DoOrderFunctionNothing = DoOrderFunction<[]>
/** @deprecated use DoOrderFunction<[A]> */
export type DoOrderFunction0<A> = DoOrderFunction<[A]>
/** @deprecated use DoOrderFunction<[A, B]> */
export type DoOrderFunction1<A, B> = DoOrderFunction<[A, B]>
/** @deprecated use DoOrderFunction<[A, B, C]> */
export type DoOrderFunction2<A, B, C> = DoOrderFunction<[A, B, C]>

interface DoOrder {
	/** The time the command is scheduled to run */
	time: number
	fcn: DoOrderFunction
	args: any[]
	/** The time at which point the command was added to the queue */
	addedTime: number
	prepareTime: number
}

export type DoOnTimeEvents = {
	error: [err: Error]
	slowCommand: [commandInfo: string]
	slowSentCommand: [info: SlowSentCommandInfo]
	slowFulfilledCommand: [info: SlowFulfilledCommandInfo]
	commandReport: [commandReport: CommandReport]
}

export enum SendMode {
	/** Send messages as quick as possible */
	BURST = 1,
	/** Send messages in order, wait for the previous message to be acknowledged before sending the next */
	IN_ORDER = 2,
}
export type DoOnTimeOptions = SlowReportOptions
export class DoOnTime extends EventEmitter<DoOnTimeEvents> {
	getCurrentTime: () => number
	private _i = 0
	private _queues = new Map<string, Map<string, DoOrder>>() // queueId -> id -> DoOrder

	private _checkQueueTimeout: any = 0
	private _disposed = false
	private _sendMode: SendMode
	private _commandsToSendNow = new Map<string, (() => Promise<any>)[]>() // queueId -> array of functions to send

	private _sendingCommands = new Set<string>() // queueId
	private _options: DoOnTimeOptions

	constructor(getCurrentTime: () => number, sendMode: SendMode = SendMode.BURST, options?: DoOnTimeOptions) {
		super()
		this.getCurrentTime = getCurrentTime
		this._sendMode = sendMode
		this._options = options || {}
	}
	public queue<TArgs extends any[]>(
		time: number,
		queueId: string | undefined,
		fcn: DoOrderFunction<TArgs>,
		...args: TArgs
	): string {
		if (isNaN(time) || time < 0) throw new Error(`DoOnTime: time argument must be >= 0 (${time})`)
		if (typeof fcn !== 'function') throw new Error(`DoOnTime: fcn argument must be a function! (${typeof fcn})`)
		const id = '_' + this._i++
		if (this._disposed) return id // nothing queued after dispose will be executed, so don't hold onto it

		if (!queueId) queueId = '_' // default
		let queue = this._queues.get(queueId)
		if (!queue) {
			queue = new Map<string, DoOrder>()
			this._queues.set(queueId, queue)
		}

		queue.set(id, {
			time: time,
			fcn: fcn,
			args: args,
			addedTime: this.getCurrentTime(),
			prepareTime: 0,
		})

		// Replace any pending check, so that it can't be left running orphaned
		clearTimeout(this._checkQueueTimeout)
		this._checkQueueTimeout = setTimeout(() => {
			this._checkQueue()
		}, 0)
		return id
	}
	public getQueue(): Array<{ id: string; queueId: string; time: number; args: any[] }> {
		const fullQueue: Array<{ id: string; queueId: string; time: number; args: any[] }> = []

		for (const [queueId, queue] of this._queues.entries()) {
			for (const [id, item] of queue.entries()) {
				fullQueue.push({
					id: id,
					queueId: queueId,
					time: item.time,
					args: item.args,
				})
			}
		}

		return fullQueue
	}
	public clearQueueAfter(time: number): void {
		for (const [queueId, queue] of this._queues.entries()) {
			for (const [id, q] of queue.entries()) {
				if (q.time > time) {
					this._remove(queueId, id)
				}
			}
		}
	}
	public clearQueueNowAndAfter(time: number): number {
		let removed = 0
		for (const [queueId, queue] of this._queues.entries()) {
			for (const [id, q] of queue.entries()) {
				if (q.time >= time) {
					this._remove(queueId, id)
					removed++
				}
			}
		}
		return removed
	}
	/**
	 * Clear the queue and stop checking it. Nothing queued after this will be executed
	 */
	dispose(): void {
		this._disposed = true
		this.clearQueueAfter(0) // clear all
		this._commandsToSendNow.clear() // and any in-order commands waiting their turn to be sent
		clearTimeout(this._checkQueueTimeout)
	}
	private _remove(queueId: string, id: string) {
		const queue = this._queues.get(queueId)
		if (queue) {
			queue.delete(id)
			if (queue.size === 0) {
				this._queues.delete(queueId)
			}
		}
	}
	private _checkQueue() {
		clearTimeout(this._checkQueueTimeout)
		if (this._disposed) return

		const now = this.getCurrentTime()
		if (isNaN(now)) {
			throw new Error('DoOnTime.getCurrentTime is broken, and is not returning a number')
		}

		let nextTime = now + 99999

		for (const [queueId, queue] of this._queues.entries()) {
			for (const [id, o] of queue.entries()) {
				if (o.time <= now) {
					o.prepareTime = this.getCurrentTime()

					let sendQueue = this._commandsToSendNow.get(queueId)
					if (!sendQueue) {
						sendQueue = []
						this._commandsToSendNow.set(queueId, sendQueue)
					}

					sendQueue.push(async () => {
						try {
							const startSend = this.getCurrentTime()
							let sentTooSlow = false
							const p = Promise.resolve(o.fcn(...o.args)).then(() => {
								if (!sentTooSlow) this._verifyFulfillCommand(o, startSend, queueId)

								this._sendCommandReport(o, startSend, queueId)
							})
							sentTooSlow = this._verifySendCommand(o, startSend, queueId)
							return p
						} catch (e) {
							return Promise.reject(e as Error)
						}
					})
					this._remove(queueId, id)
				} else {
					if (o.time < nextTime) nextTime = o.time
				}
			}
			// Go through the commands to be sent:
			this._sendNextCommand(queueId)
		}

		// schedule next check:
		const timeToNext = Math.min(1000, nextTime - now)
		this._checkQueueTimeout = setTimeout(() => {
			this._checkQueue()
		}, timeToNext)
	}
	private _sendNextCommand(queueId: string) {
		if (this._sendingCommands.has(queueId)) {
			return
		}
		this._sendingCommands.add(queueId)

		try {
			if (this._sendMode === SendMode.BURST) {
				this._sendingCommands.delete(queueId)

				const commandsToSend = this._commandsToSendNow.get(queueId) ?? []
				this._commandsToSendNow.delete(queueId)

				for (const commandToSend of commandsToSend) {
					// send all at once:
					commandToSend().catch((e) => {
						this.emit('error', e)
					})
				}
			} else {
				const sendQueue = this._commandsToSendNow.get(queueId)
				const commandToSend = sendQueue?.shift()
				if (sendQueue?.length === 0) this._commandsToSendNow.delete(queueId)

				if (commandToSend) {
					// SendMode.IN_ORDER
					// send one, wait for it to finish, then send next:
					commandToSend()
						.catch((e) => {
							this.emit('error', e)
						})
						.then(() => {
							this._sendingCommands.delete(queueId)
							// send next message:
							this._sendNextCommand(queueId)
						})
						.catch((e) => {
							this._sendingCommands.delete(queueId)
							this.emit('error', e)
						})
				} else {
					this._sendingCommands.delete(queueId)
				}
			}
		} catch (e) {
			this._sendingCommands.delete(queueId)
			throw e
		}
	}
	private representArguments(o: DoOrder) {
		if (typeof o.args[0]?.serialize === 'function') {
			return o.args[0].serialize()
		} else {
			return o.args
		}
	}
	private _verifySendCommand(o: DoOrder, send: number, queueId: string): boolean {
		// A positive value indicates that the command was sent late, compared to when it was planned to be sent
		const sendDelay: number = send - o.time
		// A positive value indicates that the command was added (to TSR) late.
		const addedDelay: number = o.addedTime - o.time
		// A posivite value indicates the time it took to generate the command internally in TSR.
		const internalDelay = send - o.addedTime

		if (this._options.limitSlowSentCommand) {
			if (sendDelay > this._options.limitSlowSentCommand) {
				const output: SlowSentCommandInfo = {
					added: o.addedTime,
					prepareTime: o.prepareTime,
					plannedSend: o.time,
					send: send,
					queueId: queueId,
					sendDelay,
					addedDelay,
					internalDelay,
					args: JSON.stringify(this.representArguments(o)),
				}
				this.emit('slowSentCommand', output)
				// Keep the old one, for backwards compatibility:
				this.emit(
					'slowCommand',
					`Slow sent command, should have been sent at ${o.time}, was ${sendDelay} ms slow (was added ${
						addedDelay >= 0 ? `${addedDelay} ms before` : `${-addedDelay} ms after`
					} planned), sendMode: ${SendMode[this._sendMode]}. Command: ${output.args}`
				)
			}
		}
		if (this._options.limitSlowSentCommand && sendDelay > this._options.limitSlowSentCommand) {
			return true
		}
		return false
	}
	private _verifyFulfillCommand(o: DoOrder, send: number, queueId: string) {
		if (this._options.limitSlowFulfilledCommand) {
			const fullfilled = this.getCurrentTime()
			const fulfilledDelay: number = fullfilled - o.time
			if (fulfilledDelay > this._options.limitSlowFulfilledCommand) {
				const output: SlowFulfilledCommandInfo = {
					added: o.addedTime,
					prepareTime: o.prepareTime,
					plannedSend: o.time,
					send: send,
					queueId: queueId,
					fullfilled: fullfilled,
					fulfilledDelay,
					args: JSON.stringify(this.representArguments(o)),
				}
				this.emit('slowFulfilledCommand', output)
				// Keep the old one, for backwards compatibility:
				this.emit(
					'slowCommand',
					`Slow fulfilled command, should have been fulfilled at ${o.time}, was ${fulfilledDelay} ms slow. Command: ${output.args}`
				)
			}
		}
	}
	private _sendCommandReport(o: DoOrder, send: number, queueId: string) {
		const fullfilled = this.getCurrentTime()
		if (this.listenerCount('commandReport') > 0) {
			const output: CommandReport = {
				added: o.addedTime,
				prepareTime: o.prepareTime,
				plannedSend: o.time,
				send: send,
				queueId: queueId,
				fullfilled: fullfilled,
				args: this.representArguments(o),
			}
			this.emit('commandReport', output)
		}
	}
}
