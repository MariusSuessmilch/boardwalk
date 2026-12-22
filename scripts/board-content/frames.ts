/**
 * Frames aus der board.json des Kurses auswählen und ordnen.
 */
import type { ContentSpur, ContentWeg } from '../../src/board/content/types'

/** Ein Frame in board.json; x und y sind die linke obere Ecke auf dem Board. */
export interface QuellFrame {
	frame: string
	titel: string
	x: number
	y: number
	breite: number
	höhe: number
	gruppe: string
	folie: string
	/** Board-lokale Zusatzfolie (lokal.ts), nicht aus board.json. */
	lokal?: true
	/** true: left out while its `data-interaktiv-dateien` are missing (board-source.ts), last in its row. */
	optional?: boolean
	/** false: Die Folie hat bewusst keinen Trainer-Leitfaden (nur bei Leitfaden aus Trainer-Notizen). */
	leitfaden?: false
}

export interface BoardJson {
	board: string
	abgeglichen_am: string
	/** Konfiguration eines Kurses (board.json im Kursordner, module.ts): Anzeigename, Stelle im Kursindex, Leitfaden. */
	name?: string
	order?: number
	guide?: 'none' | 'staff' | 'public'
	rootFolder?: boolean
	default?: boolean
	/** Gruppen in Kursreihenfolge; fehlt die Angabe, gelten die des Moduls (module.ts). */
	gruppen?: string[]
	/** Anzeigenamen der Gruppen (Gruppe → Name); ohne Angabe leitet das Board sie ab ('tag01' → 'Tag 1'). */
	gruppenNamen?: Record<string, string>
	/** Stylesheet im Modulordner mit den @font-face-Regeln eigener Schriften (schriften.ts); ohne Angabe die DIN des Boards. */
	schriften?: string
	/** Der Trainer-Leitfaden dieses Kurses ist öffentlich: Datei im Paket statt Staff-Route (leitfaden-oeffentlich.ts). */
	leitfadenOeffentlich?: boolean
	frames: QuellFrame[]
	/** Folgen von Paarfolien (Kursboard-Module, `tools/kursboard_layout.py`); Frames als Kennung aus `frames`. */
	wege?: ContentWeg[]
}

/**
 * Folgen von Paarfolien fürs Manifest: Frame-Kennungen der Quelle werden zu `ContentFrame.id` ('frame:<kennung>').
 * Eine Folge mit einem Frame, den das Manifest nicht hat, oder mit ungleich langen Spuren fällt weg (mit Hinweis).
 */
export function wegeVon(
	board: Pick<BoardJson, 'wege'>,
	frameIds: ReadonlySet<string>,
): { wege: ContentWeg[]; hinweise: string[] } {
	const wege: ContentWeg[] = []
	const hinweise: string[] = []
	const id = (kennung: string) => `frame:${kennung}`
	const spur = ({ frames, weg, farbe, schrift }: ContentSpur): ContentSpur => ({
		frames: frames.map(id),
		...(weg ? { weg } : {}),
		...(farbe ? { farbe } : {}),
		...(schrift ? { schrift } : {}),
	})
	for (const [i, quelle] of (board.wege ?? []).entries()) {
		const folge: ContentWeg = {
			...(quelle.vor ? { vor: id(quelle.vor) } : {}),
			...(quelle.nach ? { nach: id(quelle.nach) } : {}),
			oben: spur(quelle.oben),
			unten: spur(quelle.unten),
		}
		const alle = [folge.vor, folge.nach, ...folge.oben.frames, ...folge.unten.frames].filter(
			(f): f is string => f !== undefined,
		)
		const fehlt = alle.filter((f) => !frameIds.has(f))
		if (
			fehlt.length ||
			folge.oben.frames.length !== folge.unten.frames.length ||
			!folge.oben.frames.length
		) {
			hinweise.push(
				`Weg ${i + 1} aus board.json fällt weg: ${fehlt.length ? `unbekannte Frames ${fehlt.join(', ')}` : 'Spuren ungleich lang oder leer'}`,
			)
			continue
		}
		wege.push(folge)
	}
	return { wege, hinweise }
}

/**
 * Anzeigenamen der Gruppen fürs Manifest (`gruppenNamen` in board.json); ohne Angabe `undefined`. Jeder Schlüssel muss
 * eine Gruppe des Moduls sein, jeder Name ein nicht leerer Text.
 */
export function gruppenNamenVon(
	board: Pick<BoardJson, 'gruppenNamen'>,
	gruppen: readonly string[],
): Record<string, string> | undefined {
	const namen = board.gruppenNamen
	if (namen === undefined) return undefined
	if (typeof namen !== 'object' || namen === null || Array.isArray(namen)) {
		throw new Error('board.json: „gruppenNamen“ muss ein Objekt sein (Gruppe → Name)')
	}
	const aus: Record<string, string> = {}
	for (const [gruppe, name] of Object.entries(namen)) {
		if (!gruppen.includes(gruppe)) {
			throw new Error(`board.json: „gruppenNamen“ nennt die unbekannte Gruppe „${gruppe}“`)
		}
		if (typeof name !== 'string' || !name.trim()) {
			throw new Error(`board.json: „gruppenNamen.${gruppe}“ muss ein nicht leerer Text sein`)
		}
		aus[gruppe] = name.trim()
	}
	return aus
}

/** ASCII-Slug aus dem Folienordner: 'tag01/05-checkin' → 'tag01-05-checkin'. */
export function slugVon(folie: string): string {
	const slug = folie.split('/').filter(Boolean).join('-')
	if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
		throw new Error(`Folienordner „${folie}“ ergibt keinen ASCII-Slug (erlaubt: a-z, 0-9, -, /)`)
	}
	return slug
}

/** Nummer am Anfang des Ordnernamens (`tag01/05-checkin` → 5); ohne Nummer ans Ende. */
function ordnerNummer(folie: string): number {
	const nummer = /^(\d+)/.exec(folie.split('/').pop() ?? '')
	return nummer ? Number(nummer[1]) : Number.MAX_SAFE_INTEGER
}

/** Reihenfolge innerhalb einer Gruppe: optionale Folien ans Ende, sonst Ordnernummer (`02-`, dann `02b-`, dann `03-`). */
export function vergleicheInGruppe(
	a: Pick<QuellFrame, 'folie' | 'optional'>,
	b: Pick<QuellFrame, 'folie' | 'optional'>,
): number {
	return (
		Number(a.optional === true) - Number(b.optional === true) ||
		ordnerNummer(a.folie) - ordnerNummer(b.folie) ||
		a.folie.localeCompare(b.folie)
	)
}

/**
 * Frames der Kursgruppen, sortiert nach Gruppe, in der Gruppe nach Ordnernummer: Sie ist die
 * Kursreihenfolge. Die Lage auf dem Board taugt dafür nicht (Theke über der Zeile, gestapelte Paare).
 * Optionale Folien (`optional: true`) stehen am Ende ihrer Gruppe.
 */
export function kursFrames(board: BoardJson, gruppen: string[]): QuellFrame[] {
	const rang = new Map(gruppen.map((g, i) => [g, i]))
	const frames = board.frames
		.filter((f) => rang.has(f.gruppe))
		.sort((a, b) => rang.get(a.gruppe)! - rang.get(b.gruppe)! || vergleicheInGruppe(a, b))
	const slugs = new Set<string>()
	for (const f of frames) {
		const slug = slugVon(f.folie)
		if (slugs.has(slug)) throw new Error(`Folienordner „${f.folie}“ steht mehrfach in board.json`)
		slugs.add(slug)
	}
	return frames
}
