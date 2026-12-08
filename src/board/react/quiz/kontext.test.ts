import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { KursState } from '../../sync'
import { baueQuizKontext } from './kontext'

const me = (role: 'trainer' | 'freelancer' | 'teilnehmer') => ({ userId: 'u', name: 'N', role })
const basis = { kanal: null, status: 'synced' as const, dev: false, ziel: { art: 'raum' as const } }

describe('baueQuizKontext', () => {
	it('Teilnehmende: kein Staff, nicht schreibbar (Kurs-Dokument nur lesend)', () => {
		const k = baueQuizKontext({ ...basis, kurs: new KursState(new Y.Doc()), me: me('teilnehmer') })
		expect(k).toMatchObject({ staff: false, schreibbar: false, rolle: 'teilnehmer' })
	})

	it('Trainer mit beschreibbarem Kurs-Dokument: Staff und schreibbar', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		expect(baueQuizKontext({ ...basis, kurs, me: me('trainer') })).toMatchObject({
			staff: true,
			schreibbar: true,
		})
	})

	it('Freelancer in der Vorlage (nurLesen): Staff, nicht schreibbar, Hinweis zur Vorlage', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: true })
		const k = baueQuizKontext({
			...basis,
			kurs,
			me: me('freelancer'),
			ziel: { art: 'vorlage', nurLesen: true },
		})
		expect(k).toMatchObject({ staff: true, schreibbar: false })
		expect(k.nurLesenHinweis).toBe('In der Vorlage steuern Trainer das Quiz.')
	})

	it('anderswo nur lesend: allgemeiner Hinweis; ohne Kurs-Zustand nie schreibbar', () => {
		const k = baueQuizKontext({ ...basis, kurs: null, me: me('trainer') })
		expect(k.schreibbar).toBe(false)
		expect(k.nurLesenHinweis).toBe('Du kannst das Quiz hier nur ansehen.')
	})

	it('Dev ohne Anmeldung: Staff mit lokalem Kurs-Zustand', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		expect(baueQuizKontext({ ...basis, kurs, me: null, dev: true, status: 'lokal' })).toMatchObject(
			{
				staff: true,
				schreibbar: true,
				dev: true,
			},
		)
	})

	it('Vorlage spiegelt der Kontext, Kurs-Board und gewöhnlicher Raum nicht', () => {
		const kurs = new KursState(new Y.Doc(), { readOnly: false })
		const art = (a: 'raum' | 'vorlage' | 'kurs-board') =>
			baueQuizKontext({ ...basis, kurs, me: me('trainer'), ziel: { art: a } }).vorlage
		expect(art('vorlage')).toBe(true)
		expect(art('kurs-board')).toBe(false)
		expect(art('raum')).toBe(false)
	})
})
