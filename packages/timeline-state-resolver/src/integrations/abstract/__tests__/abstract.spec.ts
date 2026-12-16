/* eslint-disable vitest/expect-expect */
import { DeviceTimelineState, DeviceTimelineStateObject } from 'timeline-state-resolver-api'
import { DeviceType, StatusCode, TimelineContentAbstractAny, TSRTimelineContent } from 'timeline-state-resolver-types'
import { beforeEach, describe, expect, test } from 'vitest'

import { getDeviceContext } from '../../__tests__/testlib.js'
import { makeDeviceTimelineStateObject } from '../../../__mocks__/objects.js'
import { MockTime } from '../../../__tests__/mockTime.js'
import { AbstractCommandWithContext, AbstractDevice, AbstractDeviceState } from '../index.js'

async function getInitialisedDevice() {
	const dev = new AbstractDevice(getDeviceContext())
	await dev.init({})

	return dev
}

describe('Abstract device', () => {
	const mockTime = new MockTime()
	beforeEach(() => {
		mockTime.init()
	})

	test('Device setup', async () => {
		const device = await getInitialisedDevice()

		expect(device.connected).toBeFalsy()
		expect(device.getStatus()).toMatchObject({ statusCode: StatusCode.GOOD })
	})

	test('convertTimelineStateToDeviceState', async () => {
		const device = await getInitialisedDevice()

		const testState: DeviceTimelineState<TSRTimelineContent> = {
			time: 10,
			objects: [],
		}
		const resultState = device.convertTimelineStateToDeviceState(testState)
		expect(resultState).toBeTruthy()
		expect(resultState).toEqual({})
	})

	describe('diffState', () => {
		const LAYERNAME = 'myLayer0'

		async function compareStates(
			oldDevState: AbstractDeviceState | undefined,
			newDevState: AbstractDeviceState,
			expCommands: AbstractCommandWithContext[]
		) {
			const device = await getInitialisedDevice()

			const commands = device.diffStates(oldDevState, newDevState)

			expect(commands).toEqual(expCommands)
		}

		test('From undefined', async () => {
			await compareStates(
				undefined,
				{
					// empty
				},
				[]
			)
		})

		test('Empty states', async () => {
			await compareStates(
				{
					// empty
				},
				{
					// empty
				},
				[]
			)
		})

		test('Start object', async () => {
			await compareStates(
				{
					// empty
				},
				{
					[LAYERNAME]: createDeviceTimelineStateObject('obj0', LAYERNAME),
				},
				[
					{
						command: 'addedAbstract',
						context: 'added: obj0',
						timelineObjId: 'obj0',
					},
				]
			)
		})

		test('Change object', async () => {
			await compareStates(
				{
					[LAYERNAME]: createDeviceTimelineStateObject('obj0', LAYERNAME),
				},
				{
					[LAYERNAME]: createDeviceTimelineStateObject('obj1', LAYERNAME),
				},
				[
					{
						command: 'changedAbstract',
						context: 'changed: obj1',
						timelineObjId: 'obj1',
					},
				]
			)
		})

		test('End object', async () => {
			await compareStates(
				{
					[LAYERNAME]: createDeviceTimelineStateObject('obj0', LAYERNAME),
				},
				{
					// empty
				},
				[
					{
						command: 'removedAbstract',
						context: 'removed: obj0',
						timelineObjId: 'obj0',
					},
				]
			)
		})
	})
})

function createDeviceTimelineStateObject(
	objectId: string,
	layerName: string
): DeviceTimelineStateObject<TimelineContentAbstractAny> {
	return makeDeviceTimelineStateObject({
		id: objectId,
		enable: {
			start: 0,
		},
		layer: layerName,
		content: {
			deviceType: DeviceType.ABSTRACT,
		},
	})
}
