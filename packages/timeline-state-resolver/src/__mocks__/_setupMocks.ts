import { vi } from 'vitest'

// This file is run before all tests start.

// Use the mocks of these node_modules from this folder in every test. Unlike jest, vitest doesn't do this automatically
vi.mock('atem-connection')
vi.mock('casparcg-connection')
vi.mock('emberplus-connection')
vi.mock('got')
vi.mock('hyperdeck-connection')
vi.mock('osc')
vi.mock('threadedclass')
vi.mock('vindral-composer-connection')
vi.mock('ws')
