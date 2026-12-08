import { describe, expect, it } from 'vitest'
import {
	boardDocFileBase,
	boardDocName,
	boardPrefix,
	isValidCourseId,
	parseBoardDocFileBase,
	parseBoardDocName,
} from '../rooms.js'

const AAE = 'second'

describe('parseBoardDocName', () => {
	it('erkennt <courseId>/kurs (Primary)', () => {
		expect(parseBoardDocName('k1/kurs')).toEqual({
			courseId: 'k1',
			modul: 'primary',
			kind: 'kurs',
			generation: 0,
		})
		expect(parseBoardDocName('Kurs_2026-10/kurs')).toEqual({
			courseId: 'Kurs_2026-10',
			modul: 'primary',
			kind: 'kurs',
			generation: 0,
		})
	})

	it('erkennt dreiteilige Namen anderer Module: <courseId>/<modul>/kurs, <courseId>/<modul>/arbeit@<n>', () => {
		expect(parseBoardDocName(`k1/${AAE}/kurs`)).toEqual({
			courseId: 'k1',
			modul: AAE,
			kind: 'kurs',
			generation: 0,
		})
		expect(parseBoardDocName(`k1/${AAE}/arbeit@3`)).toEqual({
			courseId: 'k1',
			modul: AAE,
			kind: 'arbeit',
			generation: 3,
		})
	})

	it.each([
		// Primary hat nur den zweiteiligen Namen (ein Name je Dokument)
		'k1/primary/kurs',
		'k1/primary/arbeit@0',
		// unbekannte Module und Raum-Unterordner
		'k1/gibt-es-nicht/kurs',
		'k1/assets/kurs',
		'k1/backups/arbeit@1',
		'k1/SECOND/kurs',
		`k1/${AAE}/arbeit`,
		`k1/${AAE}/kurs@1`,
		`k1/${AAE}/`,
		`k1/${AAE}`,
		`${AAE}/kurs/x`,
		`../${AAE}/kurs`,
		`k1/${AAE}/kurs/x`,
		`k1//kurs`,
	])('weist den Modulnamen in %j ab', (name) => {
		expect(parseBoardDocName(name)).toBeNull()
	})

	it('arbeit nur mit Generation: <courseId>/arbeit ohne @ ist kein Dokumentname', () => {
		expect(parseBoardDocName('k1/arbeit')).toBeNull()
		expect(parseBoardDocName('Kurs_2026-10/arbeit@0')?.generation).toBe(0)
	})

	it('erkennt Generationen <courseId>/arbeit@<n>', () => {
		expect(parseBoardDocName('k1/arbeit@0')).toEqual({
			courseId: 'k1',
			modul: 'primary',
			kind: 'arbeit',
			generation: 0,
		})
		expect(parseBoardDocName('k1/arbeit@17')).toEqual({
			courseId: 'k1',
			modul: 'primary',
			kind: 'arbeit',
			generation: 17,
		})
	})

	it.each([
		'',
		'k1',
		'k1/',
		'/kurs',
		'k1/andere',
		'k1/kurs/x',
		'k1/Kurs',
		'../k1/kurs',
		'..',
		'k 1/kurs',
		'k1.x/kurs',
		'k1\u0000/kurs',
		'k1/kurs@1',
		'k1/arbeit@',
		'k1/arbeit@01',
		'k1/arbeit@-1',
		'k1/arbeit@1.5',
		'k1/arbeit@x',
		'k1/arbeit@1234567890',
	])('weist %j ab', (name) => {
		expect(parseBoardDocName(name)).toBeNull()
	})
})

describe('isValidCourseId', () => {
	it('lässt nur Buchstaben, Ziffern, _ und - zu', () => {
		expect(isValidCourseId('000')).toBe(true)
		expect(isValidCourseId('a-b_C9')).toBe(true)
		expect(isValidCourseId('')).toBe(false)
		expect(isValidCourseId('..')).toBe(false)
		expect(isValidCourseId('a/b')).toBe(false)
	})
})

describe('boardDocName', () => {
	it('baut den kanonischen Namen und ist die Umkehrung von parseBoardDocName', () => {
		expect(boardDocName('k1', 'arbeit')).toBe('k1/arbeit@0')
		expect(boardDocName('k1', 'arbeit', 3)).toBe('k1/arbeit@3')
		expect(boardDocName('k1', 'kurs', 3)).toBe('k1/kurs')
		expect(parseBoardDocName(boardDocName('k1', 'kurs'))).toEqual({
			courseId: 'k1',
			modul: 'primary',
			kind: 'kurs',
			generation: 0,
		})
		expect(parseBoardDocName(boardDocName('k1', 'arbeit', 5))?.generation).toBe(5)
	})

	it('Primary zweiteilig wie vor den Modulen, andere Module dreiteilig', () => {
		expect(boardDocName('k1', 'kurs', 0, 'primary')).toBe('k1/kurs')
		expect(boardDocName('k1', 'arbeit', 2, 'primary')).toBe('k1/arbeit@2')
		expect(boardDocName('k1', 'kurs', 0, AAE)).toBe(`k1/${AAE}/kurs`)
		expect(boardDocName('k1', 'arbeit', 4, AAE)).toBe(`k1/${AAE}/arbeit@4`)
		for (const name of [boardDocName('k1', 'kurs', 0, AAE), boardDocName('k1', 'arbeit', 4, AAE)]) {
			const ref = parseBoardDocName(name)!
			expect(boardDocName(ref.courseId, ref.kind, ref.generation, ref.modul)).toBe(name)
		}
	})

	it('boardPrefix: Ordner des Boards unter server/data/board/', () => {
		expect(boardPrefix({ courseId: '001', modul: 'primary' })).toBe('001')
		expect(boardPrefix({ courseId: '001', modul: AAE })).toBe(`001/${AAE}`)
	})
})

describe('Dateinamen', () => {
	it('Generation 0 bleibt arbeit.bin, höhere bekommen @n', () => {
		expect(boardDocFileBase(parseBoardDocName('k1/arbeit@0')!)).toBe('arbeit')
		expect(boardDocFileBase(parseBoardDocName('k1/arbeit@2')!)).toBe('arbeit@2')
		expect(boardDocFileBase(parseBoardDocName('k1/kurs')!)).toBe('kurs')
	})

	it('parseBoardDocFileBase ist die Umkehrung und kennt nur echte Dateinamen', () => {
		expect(parseBoardDocFileBase('kurs')).toEqual({ kind: 'kurs', generation: 0 })
		expect(parseBoardDocFileBase('arbeit')).toEqual({ kind: 'arbeit', generation: 0 })
		expect(parseBoardDocFileBase('arbeit@4')).toEqual({ kind: 'arbeit', generation: 4 })
		for (const bad of ['arbeit@0', 'kurs@1', 'arbeit.bin', 'notiz', 'arbeit@01']) {
			expect(parseBoardDocFileBase(bad)).toBeNull()
		}
	})
})
