import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import {
	Awareness,
	applyAwarenessUpdate,
	encodeAwarenessUpdate,
	removeAwarenessStates,
} from 'y-protocols/awareness'
import { BoardStore, type ShapeOf } from '../../core'
import { note, syncDocs } from '../../core/test-helpers'
import { Presence } from '../../sync'
import { textDoc } from '../richtext/doc'
import { EDIT_LOCK_IDLE_MS, TEXT_COMMIT_MS } from './constants'
import { setup } from './test-utils'

/**
 * Bearbeitungssperre (Presence-Feld `editing`) und Fangnetz bei gleichzeitiger Bearbeitung: zwei Personen mit je
 * eigenem Y.Doc und eigener Awareness. Dokumente werden von Hand abgeglichen (`syncDocs`), damit gleichzeitige
 * Änderungen entstehen; die Awareness läuft über `linkAwareness` wie über den Server.
 */

const cleanups: (() => void)[] = []

beforeEach(() => {
	vi.useFakeTimers()
})

afterEach(() => {
	for (const fn of cleanups.splice(0)) fn()
	vi.useRealTimers()
})

function person(name: string, doc = new Y.Doc()) {
	const ctx = setup('teilnehmer', doc)
	ctx.editor.setMe({ userId: `u-${name}`, name, role: 'teilnehmer' })
	const awareness = new Awareness(doc)
	const presence = new Presence(awareness)
	presence.setUser({ id: `u-${name}`, name })
	ctx.editor.setPresence(presence)
	const notices: string[] = []
	ctx.editor.subscribeNotices((text) => notices.push(text))
	cleanups.push(() => {
		presence.destroy()
		awareness.destroy()
	})
	return { ...ctx, awareness, presence, notices }
}

type Person = ReturnType<typeof person>

/** Leitet Awareness-Meldungen in beide Richtungen weiter (wie der Server); gibt das Trennen zurück. */
function linkAwareness(a: Awareness, b: Awareness): () => void {
	const forward =
		(to: Awareness) =>
		(
			{ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
			origin: unknown,
		) => {
			if (origin === 'remote') return
			const from = to === b ? a : b
			applyAwarenessUpdate(
				to,
				encodeAwarenessUpdate(from, [...added, ...updated, ...removed]),
				'remote',
			)
		}
	const toB = forward(b)
	const toA = forward(a)
	a.on('update', toB)
	b.on('update', toA)
	applyAwarenessUpdate(b, encodeAwarenessUpdate(a, [a.clientID]), 'remote')
	applyAwarenessUpdate(a, encodeAwarenessUpdate(b, [b.clientID]), 'remote')
	return () => {
		a.off('update', toB)
		b.off('update', toA)
	}
}

/** Anna und Bea mit einer gemeinsamen Note (Text „Start“); `linked: false` = Sperre kommt (noch) nicht an. */
function pair({ linked = true }: { linked?: boolean } = {}) {
	const anna = person('Anna')
	const bea = person('Bea')
	const base = note({ id: 'shape:n', x: 100, y: 100, index: 'a1' }) as ShapeOf<'note'>
	anna.store.create({ ...base, props: { ...base.props, richText: textDoc('Start') } })
	syncDocs(anna.doc, bea.doc)
	const link = () => linkAwareness(anna.awareness, bea.awareness)
	if (linked) link()
	return { anna, bea, id: base.id, link }
}

const textOf = (store: BoardStore, id: string) =>
	JSON.stringify((store.get(id) as ShapeOf<'note'> | undefined)?.props.richText)

function plain(node: unknown): string {
	if (!node || typeof node !== 'object') return ''
	const { text, content } = node as { text?: unknown; content?: unknown }
	if (typeof text === 'string') return text
	return Array.isArray(content) ? content.map(plain).join(' ') : ''
}

/** Alle Texte der Notes, sortiert, als reiner Text. */
function noteTexts(store: BoardStore): string[] {
	return store
		.getAll()
		.filter((s): s is ShapeOf<'note'> => s.type === 'note')
		.map((s) => plain(s.props.richText))
		.sort()
}

function type(p: Person, text: string, h?: number) {
	p.editor.updateEditing({
		props: h ? { richText: textDoc(text), h } : { richText: textDoc(text) },
	})
}

describe('Bearbeitungssperre', () => {
	it('wer bearbeitet, meldet die Shape; die andere Person kann sie nicht bearbeiten, aber auswählen und verschieben', () => {
		const { anna, bea, id } = pair()
		anna.editor.startEditing(id)
		expect(anna.presence.getLocal().editing).toBe(id)
		expect(bea.editor.getEditLock(id)?.name).toBe('Anna')

		bea.editor.startEditing(id)
		expect(bea.editor.state.editingId).toBeNull()
		expect(bea.notices).toEqual(['Wird gerade von Anna bearbeitet.'])
		expect(bea.presence.getLocal().editing).toBeUndefined()

		bea.editor.select([id])
		expect(bea.editor.state.selectedIds).toEqual([id])
		const x = bea.store.get(id)!.x
		bea.editor.nudgeSelected({ x: 10, y: 0 })
		expect(bea.store.get(id)!.x).toBe(x + 10)

		// Verlassen des Bearbeitungsmodus gibt die Sperre frei.
		anna.editor.stopEditing()
		expect(anna.presence.getLocal().editing).toBeUndefined()
		expect(bea.editor.getEditLock(id)).toBeNull()
		bea.editor.startEditing(id)
		expect(bea.editor.state.editingId).toBe(id)
		expect(anna.editor.getEditLock(id)?.name).toBe('Bea')
	})

	it('die andere Person kann eine gerade bearbeitete Shape nicht löschen (Entf, Radierer); danach wieder', () => {
		const { anna, bea, id } = pair()
		const other = note({ id: 'shape:frei', x: 600, y: 100, index: 'a2' })
		anna.store.create(other)
		syncDocs(anna.doc, bea.doc)
		anna.editor.startEditing(id)

		// Mehrfachauswahl: die freie Shape geht, die gesperrte bleibt, mit Hinweis.
		bea.editor.deleteShapes([id, other.id])
		expect(bea.store.get(id)).toBeDefined()
		expect(bea.store.get(other.id)).toBeUndefined()
		expect(bea.notices).toEqual(['Wird gerade von Anna bearbeitet.'])
		syncDocs(anna.doc, bea.doc)
		expect(anna.editor.state.editingId).toBe(id)

		anna.editor.stopEditing()
		bea.editor.deleteShapes([id])
		expect(bea.store.get(id)).toBeUndefined()
	})

	it('endet, wenn die Shape fremd gelöscht wird, bei Schreibschutz, Dokumentwechsel und Abbau des Editors', () => {
		const { anna, bea, id } = pair()
		anna.editor.startEditing(id)
		bea.store.delete(id)
		syncDocs(anna.doc, bea.doc)
		expect(anna.editor.state.editingId).toBeNull()
		expect(anna.presence.getLocal().editing).toBeUndefined()

		const second = note({ id: 'shape:m', x: 600, y: 100, index: 'a2' })
		anna.store.create(second)
		anna.editor.startEditing(second.id)
		expect(anna.presence.getLocal().editing).toBe(second.id)
		anna.editor.setReadOnly(true)
		expect(anna.presence.getLocal().editing).toBeUndefined()

		anna.editor.setReadOnly(false)
		anna.editor.startEditing(second.id)
		expect(anna.presence.getLocal().editing).toBe(second.id)
		anna.editor.setStore(new BoardStore(new Y.Doc()))
		expect(anna.presence.getLocal().editing).toBeUndefined()
		expect(bea.editor.getEditLock(second.id)).toBeNull()

		// Editor abgebaut, Verbindung lebt weiter: keine Sperre bleibt stehen.
		const third = note({ id: 'shape:o', x: 900, y: 100 })
		anna.editor.store.create(third)
		anna.editor.startEditing(third.id)
		expect(bea.editor.getEditLock(third.id)?.name).toBe('Anna')
		anna.editor.dispose()
		expect(anna.presence.getLocal().editing).toBeUndefined()
		expect(bea.editor.getEditLock(third.id)).toBeNull()
	})

	it('endet beim Schließen des Tabs (Awareness entfernt) und nach der Zeitüberschreitung ohne Abmeldung', () => {
		const { anna, bea, id } = pair()
		anna.editor.startEditing(id)
		expect(bea.editor.getEditLock(id)?.name).toBe('Anna')
		// Tab zu: Der Provider entfernt den eigenen Awareness-State (pagehide/destroy), der Server ebenso beim Trennen.
		removeAwarenessStates(anna.awareness, [anna.awareness.clientID], 'page hide')
		expect(bea.editor.getEditLock(id)).toBeNull()

		// Verbindung still weg: Ohne Erneuerung fällt der State nach 30 s bei den anderen heraus.
		const other = pair({ linked: false })
		const unlink = other.link()
		other.anna.editor.startEditing(other.id)
		expect(other.bea.editor.getEditLock(other.id)?.name).toBe('Anna')
		unlink()
		// y-protocols misst mit der echten Uhr (beim Import gebunden): so tun, als käme seit über 30 s nichts mehr;
		// die Prüfung läuft alle 3 s.
		other.bea.awareness.meta.get(other.anna.awareness.clientID)!.lastUpdated = 0
		vi.advanceTimersByTime(3000)
		expect(other.bea.editor.getEditLock(other.id)).toBeNull()
		other.bea.editor.startEditing(other.id)
		expect(other.bea.editor.state.editingId).toBe(other.id)
	})

	it('nach EDIT_LOCK_IDLE_MS ohne Eingabe frei, die nächste Eingabe sperrt wieder', () => {
		const { anna, bea, id } = pair()
		anna.editor.startEditing(id)
		vi.advanceTimersByTime(EDIT_LOCK_IDLE_MS - 1000)
		type(anna, 'Hallo')
		vi.advanceTimersByTime(EDIT_LOCK_IDLE_MS - 1000)
		expect(bea.editor.getEditLock(id)?.name).toBe('Anna')
		vi.advanceTimersByTime(1000)
		expect(bea.editor.getEditLock(id)).toBeNull()
		expect(anna.editor.state.editingId).toBe(id)
		type(anna, 'Hallo Welt')
		expect(bea.editor.getEditLock(id)?.name).toBe('Anna')
	})

	it('ohne Presence (Entwicklungsmodus ohne Sync) wie bisher', () => {
		const { editor, store } = setup()
		const n = note({ id: 'shape:solo', x: 100, y: 100 })
		store.create(n)
		expect(editor.getEditLock(n.id)).toBeNull()
		editor.startEditing(n.id)
		expect(editor.state.editingId).toBe(n.id)
		editor.updateEditing({ props: { richText: textDoc('Allein') } })
		editor.stopEditing()
		expect(textOf(store, n.id)).toBe(JSON.stringify(textDoc('Allein')))
	})
})

describe('Fangnetz bei gleichzeitiger Bearbeitung', () => {
	it('beide beginnen gleichzeitig und schreiben: beide Fassungen bleiben, die überschriebene kommt als Kopie', () => {
		const { anna, bea, id, link } = pair({ linked: false })
		anna.editor.startEditing(id)
		bea.editor.startEditing(id)
		expect(anna.editor.state.editingId).toBe(id)
		expect(bea.editor.state.editingId).toBe(id)
		// Die Sperre kommt jetzt erst an: Beide sehen die andere Person an der Note.
		link()
		expect(anna.editor.getEditLock(id)?.name).toBe('Bea')

		type(anna, 'Anna schreibt')
		type(bea, 'Bea schreibt')
		vi.advanceTimersByTime(TEXT_COMMIT_MS)
		syncDocs(anna.doc, bea.doc)
		syncDocs(anna.doc, bea.doc)

		// Genau eine Seite hat eine fremde Änderung bekommen (Yjs entscheidet den Konflikt je Feld).
		const [winner, loser] = anna.notices.length > 0 ? [bea, anna] : [anna, bea]
		const [winnerName, loserName] = winner === anna ? ['Anna', 'Bea'] : ['Bea', 'Anna']
		expect(winner.notices).toEqual([])
		expect(loser.notices).toEqual([
			`${winnerName} hat den Text gleichzeitig geändert. Deine Fassung liegt als Kopie daneben.`,
		])
		expect(winner.editor.state.editingId).toBe(id)
		const copyId = loser.editor.state.editingId!
		expect(copyId).not.toBe(id)
		expect(loser.editor.state.selectedIds).toEqual([copyId])
		expect(loser.presence.getLocal().editing).toBe(copyId)

		const copy = loser.store.get(copyId) as ShapeOf<'note'>
		const original = loser.store.get(id) as ShapeOf<'note'>
		expect(copy.meta.authorName).toBe(loserName)
		expect(copy.x).toBeGreaterThan(original.x + original.props.w)
		expect(copy.y).toBe(original.y)
		expect(noteTexts(anna.store)).toEqual(['Anna schreibt', 'Bea schreibt'])
		expect(textOf(anna.store, id)).toBe(JSON.stringify(textDoc(`${winnerName} schreibt`)))

		// Weiterschreiben: jede Person in ihrer Fassung, keine überschreibt die andere.
		type(loser, `${loserName} schreibt weiter`)
		type(winner, `${winnerName} schreibt weiter`)
		loser.editor.stopEditing()
		winner.editor.stopEditing()
		syncDocs(anna.doc, bea.doc)
		expect(noteTexts(bea.store)).toEqual(['Anna schreibt weiter', 'Bea schreibt weiter'])
		expect(textOf(bea.store, id)).toBe(JSON.stringify(textDoc(`${winnerName} schreibt weiter`)))
		expect(anna.presence.getLocal().editing).toBeUndefined()
		expect(bea.presence.getLocal().editing).toBeUndefined()
	})

	it('noch nicht geschriebene Eingabe geht in die Kopie, nie in die fremd geänderte Note', () => {
		const { anna, bea, id } = pair({ linked: false })
		anna.editor.startEditing(id)
		bea.editor.startEditing(id)
		type(anna, 'Anna zuerst')
		vi.advanceTimersByTime(TEXT_COMMIT_MS)
		type(bea, 'Bea gleichzeitig', 260)
		syncDocs(anna.doc, bea.doc)

		expect(bea.notices).toEqual([
			'Jemand anderes hat den Text gleichzeitig geändert. Deine Fassung liegt als Kopie daneben.',
		])
		const copyId = bea.editor.state.editingId!
		expect(copyId).not.toBe(id)
		expect((bea.store.get(copyId) as ShapeOf<'note'>).props.h).toBe(260)
		vi.advanceTimersByTime(TEXT_COMMIT_MS)
		syncDocs(anna.doc, bea.doc)
		expect(textOf(anna.store, id)).toBe(JSON.stringify(textDoc('Anna zuerst')))
		expect(textOf(anna.store, copyId)).toBe(JSON.stringify(textDoc('Bea gleichzeitig')))
		expect(anna.notices).toEqual([])
		expect(anna.editor.state.editingId).toBe(id)
	})

	it('wer noch nichts geändert hat, verlässt die Bearbeitung ohne Kopie und ohne Auswahl', () => {
		const { anna, bea, id, link } = pair({ linked: false })
		anna.editor.startEditing(id)
		bea.editor.startEditing(id)
		link()
		type(anna, 'Anna schreibt')
		vi.advanceTimersByTime(TEXT_COMMIT_MS)
		syncDocs(anna.doc, bea.doc)

		expect(bea.editor.state.editingId).toBeNull()
		expect(bea.editor.state.selectedIds).toEqual([])
		expect(bea.notices).toEqual(['Wird gerade von Anna bearbeitet.'])
		expect(bea.presence.getLocal().editing).toBeUndefined()
		expect(bea.store.getAll()).toHaveLength(1)
		expect(textOf(bea.store, id)).toBe(JSON.stringify(textDoc('Anna schreibt')))
	})

	it('fremdes Verschieben oder Umfärben während der Bearbeitung ist kein Konflikt', () => {
		const { anna, bea, id } = pair()
		anna.editor.startEditing(id)
		type(anna, 'Anna schreibt')
		vi.advanceTimersByTime(TEXT_COMMIT_MS)
		syncDocs(anna.doc, bea.doc)
		bea.store.update(id, { x: 300, props: { color: 'blue' } })
		syncDocs(anna.doc, bea.doc)

		expect(anna.notices).toEqual([])
		expect(anna.editor.state.editingId).toBe(id)
		expect(anna.store.getAll()).toHaveLength(1)
		type(anna, 'Anna schreibt weiter')
		anna.editor.stopEditing()
		syncDocs(anna.doc, bea.doc)
		const shape = bea.store.get(id) as ShapeOf<'note'>
		expect(shape.x).toBe(300)
		expect(shape.props.color).toBe('blue')
		expect(textOf(bea.store, id)).toBe(JSON.stringify(textDoc('Anna schreibt weiter')))
	})
})

describe('Text ohne Verbindung geändert', () => {
	/** Beide ändern den Text, ohne einander zu sehen, und beenden die Bearbeitung; dann treffen sich die Stände. */
	async function apart(present: 'beide' | 'nur-anna') {
		const { anna, bea, id } = pair({ linked: false })
		for (const [p, text] of [
			[anna, 'Anna ohne Netz'],
			[bea, 'Bea fertig'],
		] as const) {
			p.editor.startEditing(id)
			type(p, text)
			p.editor.stopEditing()
		}
		if (present === 'nur-anna') Y.applyUpdate(anna.doc, Y.encodeStateAsUpdate(bea.doc), 'remote')
		else syncDocs(anna.doc, bea.doc)
		await vi.advanceTimersByTimeAsync(0)
		if (present === 'beide') syncDocs(anna.doc, bea.doc)
		await vi.advanceTimersByTimeAsync(2000)
		if (present === 'beide') syncDocs(anna.doc, bea.doc)
		return { anna, bea }
	}

	it('beide Fassungen bleiben, genau einmal', async () => {
		const { anna, bea } = await apart('beide')
		expect(noteTexts(anna.store)).toEqual(['Anna ohne Netz', 'Bea fertig'])
		expect(noteTexts(bea.store)).toEqual(['Anna ohne Netz', 'Bea fertig'])
		expect([...anna.notices, ...bea.notices]).toHaveLength(1)
	})

	it('auch wenn die andere Person schon gegangen ist', async () => {
		const { anna } = await apart('nur-anna')
		expect(noteTexts(anna.store)).toEqual(['Anna ohne Netz', 'Bea fertig'])
	})
})
