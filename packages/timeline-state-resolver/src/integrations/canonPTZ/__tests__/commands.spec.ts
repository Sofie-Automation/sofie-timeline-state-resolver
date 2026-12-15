import {
	CapabilitiesQuery,
	PowerMode,
	PowerModeQuery,
	RecallPresetCommand,
	validatePresetNumber,
} from '../camera/commands/index.js'

describe('Canon PTZ commands', () => {
	test('PowerModeQuery', () => {
		const cmd = new PowerModeQuery()
		expect(cmd.serialize()).toEqual({ endpoint: 'info.cgi', params: { item: 'f.standby' } })
		expect(cmd.deserializeResponse({ 'f.standby': 'standby' })).toBe(PowerMode.Standby)
		expect(cmd.deserializeResponse({ 'f.standby': 'idle' })).toBe(PowerMode.Idle)
		expect(cmd.deserializeResponse({})).toBe(PowerMode.Idle)
	})

	test('CapabilitiesQuery', () => {
		const cmd = new CapabilitiesQuery()
		expect(cmd.serialize()).toEqual({
			endpoint: 'info.cgi',
			params: { item: 's.hardware,s.firmware,s.protocol,p.count' },
		})
		expect(
			cmd.deserializeResponse({
				's.hardware': 'CR-N500',
				's.firmware': '1.2.0',
				's.protocol': '1.3',
				'p.count': '100',
			})
		).toEqual({
			hardware: 'CR-N500',
			firmware: '1.2.0',
			protocol: '1.3',
			presetCount: 100,
		})
		expect(cmd.deserializeResponse({}).presetCount).toBeUndefined()
	})

	test('RecallPresetCommand', () => {
		expect(new RecallPresetCommand(5).serialize()).toEqual({ endpoint: 'control.cgi', params: { p: 5 } })
	})

	test('RecallPresetCommand.validate', () => {
		const caps = { presetCount: 10 }
		expect(new RecallPresetCommand(5).validate(caps).serialize().params).toEqual({ p: 5 })
		expect(new RecallPresetCommand(10).validate(caps).serialize().params).toEqual({ p: 10 })
		expect(() => new RecallPresetCommand(0).validate(caps)).toThrow(RangeError)
		expect(() => new RecallPresetCommand(11).validate(caps)).toThrow(RangeError)
		expect(() => new RecallPresetCommand(1.5).validate(caps)).toThrow(RangeError)
	})

	test('validatePresetNumber', () => {
		expect(() => validatePresetNumber(1)).not.toThrow()
		expect(() => validatePresetNumber(100)).not.toThrow() // default preset count
		expect(() => validatePresetNumber(101)).toThrow(RangeError)
		expect(() => validatePresetNumber(5, 4)).toThrow(RangeError)
	})
})
