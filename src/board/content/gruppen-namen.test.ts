import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	installationGruppenNamen,
	mitInstallationsNamen,
	parseInstallationGruppenNamen,
	resetInstallationGruppenNamen,
} from './gruppen-namen'
import type { BoardContentManifest } from './types'

afterEach(() => {
	resetInstallationGruppenNamen()
	vi.unstubAllGlobals()
})

describe('parseInstallationGruppenNamen', () => {
	it('takes an object of names', () => {
		expect(parseInstallationGruppenNamen({ tag01: 'Day 1', extra: 'Extra' })).toEqual({
			tag01: 'Day 1',
			extra: 'Extra',
		})
	})

	it('rejects anything else with a readable message', () => {
		expect(() => parseInstallationGruppenNamen([])).toThrow(/expected an object/)
		expect(() => parseInstallationGruppenNamen({ a: 1 })).toThrow(/"a"/)
		expect(() => parseInstallationGruppenNamen({ a: ' ' })).toThrow(/"a"/)
	})
})

describe('installationGruppenNamen', () => {
	it('loads /theme/group-names.json once', async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ tag01: 'Day 1' })))
		vi.stubGlobal('fetch', fetchMock)
		expect(await installationGruppenNamen()).toEqual({ tag01: 'Day 1' })
		expect(await installationGruppenNamen()).toEqual({ tag01: 'Day 1' })
		expect(fetchMock).toHaveBeenCalledTimes(1)
		expect(fetchMock).toHaveBeenCalledWith('/theme/group-names.json')
	})

	it('counts a missing, broken or unreachable file as empty', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
		expect(await installationGruppenNamen()).toEqual({})
		resetInstallationGruppenNamen()
		vi.stubGlobal('fetch', async () => new Response('[1]'))
		expect(await installationGruppenNamen()).toEqual({})
		resetInstallationGruppenNamen()
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('offline')
		})
		expect(await installationGruppenNamen()).toEqual({})
	})
})

describe('mitInstallationsNamen', () => {
	const manifest = { gruppenNamen: { tour: 'Tour' } } as unknown as BoardContentManifest

	it('puts the names of the course above those of the installation', () => {
		const out = mitInstallationsNamen(manifest, { tour: 'Other', tag01: 'Day 1' })
		expect(out.gruppenNamen).toEqual({ tour: 'Tour', tag01: 'Day 1' })
	})

	it('returns the manifest itself when the installation has no names', () => {
		expect(mitInstallationsNamen(manifest, {})).toBe(manifest)
	})
})
