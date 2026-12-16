import { vi } from 'vitest'

import * as atemConnection from './atem-connection.js'
import * as casparcgConnection from './casparcg-connection.js'
import * as emberplusConnection from './emberplus-connection.js'
import * as emberplus from './emberplus.js'
import * as got from './got.js'
import * as hyperdeckConnection from './hyperdeck-connection.js'
import * as net from './net.js'
import * as osc from './osc.js'
import * as vConnection from './v-connection.js'
import * as vindralComposerConnection from './vindral-composer-connection.js'
import * as ws from './ws.js'

// Note: Due to the nature of threadedClass, jests' normal module-mocks
// (just adding the mock-file in an adjecent __mocks__ directory)
// does not work properly and need to be set up like this..

export function setupAllMocks() {
	vi.mock('atem-connection', () => atemConnection)
	vi.mock('vindral-composer-connection', () => vindralComposerConnection)
	vi.mock('casparcg-connection', () => casparcgConnection)
	vi.mock('emberplus-connection', () => emberplusConnection)
	vi.mock('emberplus', () => emberplus)
	vi.mock('got', () => got)
	vi.mock('hyperdeck-connection', () => hyperdeckConnection)
	vi.mock('net', () => net)
	vi.mock('osc', () => osc)
	vi.mock('@tv2media/v-connection', () => vConnection)
	vi.mock('ws', () => ws)
}
