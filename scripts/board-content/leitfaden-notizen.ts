/**
 * Trainer-Leitfaden aus Trainer-Notizen (Kurse mit `leitfaden: 'notizen'`, der Standard): je Folienordner der Quelle
 * eine leitfaden.md → server/board-content/<modul>/leitfaden.json (LeitfadenDatei v2; ein Adapter kann den Leitfaden
 * auch aus einer anderen Quelle bauen, adapter.ts `guide`).
 *
 * Format der Notiz: Frontmatter mit `depth` (deep | medium | mention) und `duration` (z. B.
 * 12min), danach Abschnitte „# Überschrift“ mit Listen („- “ oder „1. “, eine Ebene tiefer „  - “ oder „  1. “) oder
 * Absätzen; inline **fett**, `code` und [Links](https://…). Anderes (tiefere Einrückung, offene Sternchen, Tabellen) ist
 * ein Fehler.
 *
 * Übernommen werden: Titel aus dem Frame, Nummer aus dem Folienordner (`tag01/05-tech-check` → 5), die Angaben
 * „Dauer“ und „Tiefe“ und die Abschnitte als HTML (h3, ul/ol/li, p, strong, code; geprüft mit der Allowlist aus
 * server/content/guide-allowlist.ts). Ein Frame ohne leitfaden.md ist ein Fehler, außer board.json markiert ihn mit `"leitfaden": false`
 * (z. B. die Lösungs-Frames): Das Board zeigt dann „Für diese Folie gibt es keinen Leitfaden“.
 *
 * Änderungserkennung: je Notiz ein SHA-256 über den Dateiinhalt in `quelle.dateien` (Schlüssel: Pfad relativ zum
 * Modulordner); `pruefeNotizen` vergleicht ihn mit der Quelle.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
	ContentFrame,
	LeitfadenAngabe,
	LeitfadenDatei,
	LeitfadenFolie,
} from '../../src/board/content/types'
import { allowlistVerstoesse } from '../../server/content/guide-allowlist'
import type { LeitfadenErgebnis } from './adapter'

/** Dateiname der Notiz im Folienordner. */
export const NOTIZ = 'leitfaden.md'

const TIEFEN: Record<string, string> = {
	deep: 'tief',
	medium: 'mittel',
	mention: 'nur erwähnen',
}

type FrameKern = Pick<ContentFrame, 'id' | 'folie' | 'gruppe' | 'titel' | 'lokal'>

export interface Notiz {
	angaben: LeitfadenAngabe[]
	html: string
}

const ESCAPES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
}

function esc(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ESCAPES[c])
}

/**
 * Inline-Markdown: `code` und **fett** (auch um Code herum), alles andere als Text. Ein übrig gebliebener Backtick
 * oder ein offenes ** ist ein Fehler.
 */
export function inlineHtml(text: string, ort: string, fehler: string[]): string {
	const codes: string[] = []
	const ohneCode = text.replace(/`([^`]*)`/g, (_, code: string) => {
		codes.push(`<code>${esc(code)}</code>`)
		return `\u0000${codes.length - 1}\u0000`
	})
	if (ohneCode.includes('`')) {
		fehler.push(`${ort}: Backtick ohne Gegenstück („${text.slice(0, 40)}“)`)
	}
	const html = esc(ohneCode)
		.replace(
			/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
			'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
		)
		.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
	if (html.includes('**')) fehler.push(`${ort}: ** ohne Gegenstück („${text.slice(0, 40)}“)`)
	return html.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)])
}

/** Frontmatter (`key: wert` je Zeile) und Rest; ohne Frontmatter null. */
function frontmatter(text: string): { felder: Record<string, string>; rest: string } | null {
	const treffer = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
	if (!treffer) return null
	const felder: Record<string, string> = {}
	for (const zeile of treffer[1].split(/\r?\n/)) {
		const feld = /^([A-Za-z_][\w-]*):\s*(.*?)\s*$/.exec(zeile)
		if (feld) felder[feld[1]] = feld[2].replace(/^(['"])(.*)\1$/, '$2')
	}
	return { felder, rest: text.slice(treffer[0].length) }
}

function angaben(felder: Record<string, string>, ort: string, fehler: string[]): LeitfadenAngabe[] {
	const aus: LeitfadenAngabe[] = []
	const dauer = /^(\d+)\s*min$/i.exec(felder.duration ?? '')
	if (dauer) aus.push({ label: 'Dauer', wert: `${dauer[1]} Min.`, vorschlag: false })
	else fehler.push(`${ort}: duration „${felder.duration ?? ''}“ ist keine Dauer wie 12min`)
	const tiefe = TIEFEN[felder.depth ?? '']
	if (tiefe) aus.push({ label: 'Tiefe', wert: tiefe, vorschlag: false })
	else
		fehler.push(
			`${ort}: depth „${felder.depth ?? ''}“ (erlaubt: ${Object.keys(TIEFEN).join(', ')})`,
		)
	return aus
}

/** Abschnitte der Notiz als HTML: h3, Listen mit einer Unterebene, Absätze. */
function koerperHtml(rest: string, ort: string, fehler: string[]): string {
	const aus: string[] = []
	/** Offene Liste der obersten Ebene: Punkte mit ihrer Unterliste. */
	let liste: {
		tag: 'ul' | 'ol'
		punkte: { text: string; unter: { tag: 'ul' | 'ol'; punkte: string[] } | null }[]
	} | null = null
	let absatz: string[] = []
	const schliesseAbsatz = () => {
		if (absatz.length) aus.push(`<p>${absatz.join(' ')}</p>`)
		absatz = []
	}
	const schliesseListe = () => {
		if (!liste) return
		const punkte = liste.punkte.map(({ text, unter }) => {
			const innen = unter
				? `<${unter.tag}>${unter.punkte.map((p) => `<li>${p}</li>`).join('')}</${unter.tag}>`
				: ''
			return `<li>${text}${innen}</li>`
		})
		aus.push(`<${liste.tag}>${punkte.join('')}</${liste.tag}>`)
		liste = null
	}
	rest.split(/\r?\n/).forEach((zeile, i) => {
		const wo = `${ort}:${i + 1}`
		if (!zeile.trim()) {
			schliesseAbsatz()
			return
		}
		const kopf = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(zeile)
		const oben = /^(?:([-*])|\d+\.)\s+(.*)$/.exec(zeile)
		const unter = /^ {2,3}(?:([-*])|(\d+)\.)\s+(.*)$/.exec(zeile)
		if (kopf) {
			schliesseAbsatz()
			schliesseListe()
			aus.push(`<h3>${inlineHtml(kopf[1], wo, fehler)}</h3>`)
		} else if (oben) {
			schliesseAbsatz()
			const tag = oben[1] ? 'ul' : 'ol'
			if (liste && liste.tag !== tag) schliesseListe()
			liste ??= { tag, punkte: [] }
			liste.punkte.push({ text: inlineHtml(oben[2].trim(), wo, fehler), unter: null })
		} else if (zeile.trimStart().startsWith('|')) {
			fehler.push(`${wo}: Tabellen gehen in Trainer-Notizen nicht, bitte als Liste schreiben`)
		} else if (unter) {
			const letzter = liste?.punkte.at(-1)
			if (!letzter) {
				fehler.push(`${wo}: eingerückter Listenpunkt ohne Punkt darüber`)
				return
			}
			const tag = unter[1] ? 'ul' : 'ol'
			letzter.unter ??= { tag, punkte: [] }
			if (letzter.unter.tag !== tag) fehler.push(`${wo}: Unterliste mischt - und 1.`)
			letzter.unter.punkte.push(inlineHtml(unter[3].trim(), wo, fehler))
		} else if (/^\s/.test(zeile)) {
			fehler.push(
				`${wo}: eingerückte Zeile wird nicht unterstützt („${zeile.trim().slice(0, 40)}“)`,
			)
		} else {
			schliesseListe()
			absatz.push(inlineHtml(zeile.trim(), wo, fehler))
		}
	})
	schliesseAbsatz()
	schliesseListe()
	return aus.join('\n')
}

/** Eine Notiz lesen: Angaben aus dem Frontmatter, Abschnitte als HTML. */
export function leseNotiz(text: string, ort: string): { notiz: Notiz | null; fehler: string[] } {
	const fehler: string[] = []
	const teile = frontmatter(text.replace(/^﻿/, ''))
	if (!teile) return { notiz: null, fehler: [`${ort}: Frontmatter (depth, duration) fehlt`] }
	const notiz = {
		angaben: angaben(teile.felder, ort, fehler),
		html: koerperHtml(teile.rest, ort, fehler),
	}
	const verstoesse = allowlistVerstoesse(notiz.html)
	if (verstoesse.length) fehler.push(`${ort}: ${verstoesse.join(', ')}`)
	return { notiz, fehler }
}

function hash(text: string): string {
	return createHash('sha256').update(text).digest('hex')
}

/** Nummer der Folie im Kurstag aus dem Ordnernamen ('tag01/05-tech-check' → '5'); ohne Nummer leer. */
export function nummerVon(folie: string): string {
	const nummer = /^(\d+)/.exec(folie.split('/').pop() ?? '')
	return nummer ? String(Number(nummer[1])) : ''
}

/**
 * Notizen lesen, den Frames zuordnen und die Leitfaden-Datei bauen. Schreibt nichts. `ohneLeitfaden`: Folienordner,
 * die bewusst keinen Leitfaden haben (board.json `"leitfaden": false`); lokale Zusatzfolien haben nie einen.
 * `gruppenNamen` (aus dem Manifest): Anzeigenamen der Gruppen, je Folie als `gruppenName` übernommen.
 */
export function baueLeitfadenAusNotizen(opts: {
	modulOrdner: string
	modul: string
	frames: FrameKern[]
	ohneLeitfaden: ReadonlySet<string>
	quelle: Omit<LeitfadenDatei['quelle'], 'dateien'>
	gruppenNamen?: Record<string, string>
}): LeitfadenErgebnis {
	const fehler: string[] = []
	const warnungen: string[] = []
	const dateien: Record<string, string> = {}
	const folien: LeitfadenFolie[] = []
	for (const frame of opts.frames) {
		if (frame.lokal) continue
		const rel = `${frame.folie}/${NOTIZ}`
		const pfad = join(opts.modulOrdner, rel)
		const ohne = opts.ohneLeitfaden.has(frame.folie)
		if (!existsSync(pfad)) {
			if (!ohne) fehler.push(`Kein Leitfaden für ${frame.folie} (${rel} fehlt)`)
			continue
		}
		if (ohne)
			warnungen.push(`${rel}: Frame ist als „ohne Leitfaden“ markiert, Notiz wird übernommen`)
		const text = readFileSync(pfad, 'utf8')
		dateien[rel] = hash(text)
		const { notiz, fehler: f } = leseNotiz(text, rel)
		fehler.push(...f)
		if (!notiz) continue
		folien.push({
			frameId: frame.id,
			folie: frame.folie,
			gruppe: frame.gruppe,
			...(opts.gruppenNamen?.[frame.gruppe]
				? { gruppenName: opts.gruppenNamen[frame.gruppe] }
				: {}),
			nr: nummerVon(frame.folie),
			titel: frame.titel,
			format: '',
			angaben: notiz.angaben,
			html: notiz.html,
		})
	}
	return {
		datei: {
			version: 2,
			modul: opts.modul,
			quelle: { ...opts.quelle, dateien },
			folien,
		},
		fehler,
		warnungen,
		gelesen: { kapitel: Object.keys(dateien).length, artikel: folien.length },
	}
}

/**
 * Unterschiede zwischen den Notizen der Quelle und dem Stand in `gespeichert`: je Notiz „geändert“, „neu“ oder
 * „fehlt“. Leer = unverändert. `folien`: Folienordner, deren Notizen zählen (aus dem Manifest).
 */
export function pruefeNotizen(
	modulOrdner: string,
	gespeichert: LeitfadenDatei,
	folien: string[],
): string[] {
	const alt = gespeichert.quelle?.dateien ?? {}
	const meldungen: string[] = []
	const jetzt = new Set<string>()
	for (const folie of folien) {
		const rel = `${folie}/${NOTIZ}`
		const pfad = join(modulOrdner, rel)
		if (!existsSync(pfad)) continue
		jetzt.add(rel)
		const neu = hash(readFileSync(pfad, 'utf8'))
		if (!(rel in alt)) meldungen.push(`${rel}: neu`)
		else if (alt[rel] !== neu) meldungen.push(`${rel}: geändert`)
	}
	for (const rel of Object.keys(alt)) if (!jetzt.has(rel)) meldungen.push(`${rel}: fehlt`)
	return meldungen
}
