/** The limits per IP count the browser's address, and a browser cannot choose it (server/rate-limit.ts). */
import type { Request } from 'express'
import { describe, expect, it } from 'vitest'
import { clientIp } from '../../server/rate-limit.js'

const from = (peer: string, claimed?: string) =>
	clientIp({
		headers: claimed ? { 'x-real-ip': claimed } : {},
		socket: { remoteAddress: peer },
	} as unknown as Request)

describe('clientIp', () => {
	it('believes X-Real-IP from a proxy on this computer or in the Docker network', () => {
		for (const proxy of ['127.0.0.1', '::1', '::ffff:172.18.0.4', '10.0.0.3']) {
			expect(from(proxy, '203.0.113.9')).toBe('203.0.113.9')
		}
	})
	it('ignores it from the internet', () => {
		expect(from('198.51.100.7', '203.0.113.9')).toBe('198.51.100.7')
		expect(from('::ffff:172.40.0.4', '203.0.113.9')).toBe('::ffff:172.40.0.4')
	})
	it('falls back to the connection', () => {
		expect(from('127.0.0.1')).toBe('127.0.0.1')
	})
})
