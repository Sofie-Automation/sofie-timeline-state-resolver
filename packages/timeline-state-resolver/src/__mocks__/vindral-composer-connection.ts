import { EventEmitter } from 'events'

import { vi } from 'vitest'

export class VindralComposer extends EventEmitter {
	connect = vi.fn().mockResolvedValue(undefined)
	disconnect = vi.fn()
	removeAllListeners = vi.fn()
	triggerConnector = vi.fn()
	triggerConnectorByValue = vi.fn()
	setLayerSource = vi.fn()
	executeScriptFunction = vi.fn()
}
