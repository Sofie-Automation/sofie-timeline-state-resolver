import { control, encodeParams, info } from '../camera/protocol/index.js'

describe('XC requests', () => {
	test('info and control build requests for their endpoints', () => {
		expect(info(['s.hardware', 'p.count'])).toEqual({ endpoint: 'info.cgi', params: { item: 's.hardware,p.count' } })
		expect(control({ p: 3 })).toEqual({ endpoint: 'control.cgi', params: { p: 3 } })
	})

	test('encodeParams leaves out undefined values and keeps commas readable', () => {
		expect(encodeParams({ item: 'a,b', p: 3, skip: undefined, 'c.1': 'x y' })).toBe('item=a,b&p=3&c.1=x%20y')
		expect(encodeParams({})).toBe('')
	})
})
