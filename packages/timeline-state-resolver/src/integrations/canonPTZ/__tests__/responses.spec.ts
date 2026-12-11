import { parseXcResponse, toInt } from '../camera/protocol/index.js'

describe('XC responses', () => {
	test('parseXcResponse reads all three line forms and ignores other lines', () => {
		expect(parseXcResponse('s.hardware:=CR-N500\np==3\r\ntime=123\ngarbage')).toEqual({
			's.hardware': 'CR-N500',
			p: '3',
			time: '123',
		})
	})

	test('toInt returns undefined for missing or non-numeric values', () => {
		expect(toInt('42')).toBe(42)
		expect(toInt(undefined)).toBeUndefined()
		expect(toInt('')).toBeUndefined()
		expect(toInt('abc')).toBeUndefined()
	})
})
