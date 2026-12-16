import { TransportStatus as UpstreamTransportStatus } from 'hyperdeck-connection'
import { describe, expect, test } from 'vitest'

import { TransportStatus as LocalTransportStatus } from '../index.js'

describe('Hyperdeck types', () => {
	test('Hyperdeck types: TransportStatus', async () => {
		expect(LocalTransportStatus).toEqual(UpstreamTransportStatus)
	})
})
