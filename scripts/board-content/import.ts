/**
 * Content-Import für das eigene Board (Spec: docs/superpowers/specs/2026-10-14-eigenes-whiteboard-design.md).
 *
 *   npm run board:content -- --modul <name> [--quelle <pfad>] [--ordner <pfad>] [--diff-ordner <pfad>] [--nur-leitfaden [--pruefen]]
 *   npm run board:content -- --modul <name> --nur-lokal [--lokal <ordner>] [--diff-ordner <pfad>]
 *   npm run board:content -- --modul <name> --nur-index
 *   npm run board:content -- --adapter <datei> --modul <name> …
 *
 * --modul wählt den Kurs (module.ts; ohne Angabe der Standardkurs des Kursindex): Modulordner der Quelle, Board-Name,
 * Gruppen (aus board.json) und Leitfaden-Quelle. Die Konfiguration kommt aus `content-quellen/<name>/board.json` (im
 * Repo oder in der Quelle) oder, mit `--ordner <pfad>`, aus `<quelle>/<pfad>/board.json`; ohne --quelle ist die Quelle
 * dieses Repo. Was nur die Quellen einer Organisation brauchen (Tabelle ihrer Kurse, Leitfaden aus einem anderen
 * Dokument, Videos, zusätzliche Frame-Inhalte, weitere Asset-Ordner), bringt ein Adapter mit (adapter.ts):
 * `--adapter <datei>` und die Liste in adapters.local.ts, falls es sie gibt.
 *
 * Liest <modulordner>/board.json und die Folienordner der Quelle (nur lesend) und schreibt nach
 * public/board-content/<modul>/: slides/<slug>.html (Shadow-DOM-Fragment), thumbs/<slug>.webp (480 px),
 * thumbs-s/<slug>.webp (160 px, Übersicht),
 * assets/**, docs/<slug>-<n>.txt, manifest.json und import-bericht.json. Der Ordner wird dabei neu aufgebaut.
 *
 * Rasterbilder werden auf höchstens die doppelte dargestellte Größe verkleinert und WebP (bilder.ts); gemessen
 * wird im gerenderten Fragment, der Treue-Check läuft danach mit den verkleinerten Bildern.
 *
 * Trainer-Leitfaden: aus den Trainer-Notizen der Folienordner (leitfaden-notizen.ts) oder, bei einem Kurs mit
 * `leitfaden: 'adapter'`, aus der Quelle, die der Adapter liefert → server/board-content/<modul>/leitfaden.json, nicht
 * unter public/ (nur Staff darf ihn sehen). Ausnahme: Erklärt ein Kurs seinen Leitfaden in board.json für öffentlich
 * (`"leitfadenOeffentlich": true`, leitfaden-oeffentlich.ts), liegt er als public/board-content/<modul>/
 * leitfaden-oeffentlich.json im Paket, das Manifest nennt ihn (`leitfaden`) und unter server/ entsteht keine Datei.
 * Fehlt einem Frame der Leitfaden, endet der Import mit Rückgabewert 1. Mit
 * --nur-leitfaden läuft nur dieser Schritt, gegen das vorhandene manifest.json (ohne Rendern, ohne board.json, die
 * Quelle muss dafür kein git-Repo sein). --pruefen schreibt nichts: Es vergleicht die Leitfaden-Quelle mit den
 * Prüfsummen in leitfaden.json und endet mit 1, wenn sie sich seit dem Import geändert hat. Ein Kurs ohne Leitfaden
 * (`leitfaden: 'keiner'`) überspringt diesen Schritt: keine leitfaden.json, kein Fehler.
 *
 * Kopiertexte auf der Folie: Jedes Element mit data-miro="code" bekommt im Fragment data-kopiertext="<n>" (marken.ts,
 * setzeAnker), sein Kopiertext im Manifest `anker: n`; dort zeigt das Board das Kopier-Symbol statt einer Karte.
 *
 * Dateien zum Herunterladen: <meta name="kursboard-datei" content="<datei>" data-titel="…"> im Kopf (marken.ts, leseDatei:
 * im Ordner der Folie, .csv/.txt/.xlsx/.pdf/.json/.md, höchstens 5 MB) → unverändert nach docs/<slug>-<n><endung>, im
 * Manifest ein Kopiertext mit `art: 'datei'`, `dateiname` und `bytes` (docs.ts, docEintraege); das Board zeigt dafür
 * eine Karte mit „Herunterladen“. Kopiertexte und Dateien stehen in der Reihenfolge des Kopfs.
 *
 * Interaktive Bereiche (interaktiv.ts): data-interaktiv="<datei>.html" in folie.html → data-interaktiv="<n>" im
 * Fragment, die geprüfte Datei unter interaktiv/<slug>-<n>.html, im Manifest ContentFrame.interaktiv. Weitere Dateien
 * (data-interaktiv-dateien, aus build/ der Quelle) → interaktiv/<slug>-<n>/ (nicht im Git); fehlt eine, steht es in den
 * Hinweisen.
 *
 * Quiz-Bereiche (quiz.ts): data-quiz="quiz.json" in folie.html → data-quiz="<n>" im Fragment, die bereinigte Fragedatei
 * unter quiz/<slug>-<n>.json, im Manifest ContentFrame.quiz (mit Lage des Bereichs, gemessen im Original). Auch auf
 * lokalen Folien erlaubt.
 *
 * Zusätzliche Frame-Inhalte und Erklärvideos kommen aus den Hooks `mergeFrames` und `videos` der Adapter; was ein
 * Video-Hook weglässt, meldet er, der Import bricht nicht ab (ContentFrame.videos, Ablage videos/ im Paket).
 *
 * Zwei Wege (frames.ts, wegeVon): Die Folgen von Paarfolien aus `wege` in board.json kommen mit Frame-IDs ins Manifest
 * (`wege`); daraus zeichnet das Board Weiche, Spuren und Zusammenführung.
 *
 * Eigenes Aussehen eines Moduls (beides optional in board.json): `gruppenNamen` (Gruppe → Anzeigename) kommt unverändert
 * ins Manifest, `schriften` nennt ein Stylesheet im Modulordner, dessen @font-face-Regeln (Dateien unter public/) als
 * `schriften` ins Manifest kommen (schriften.ts); der Treue-Check deklariert sie auf der Prüfseite wie das Board.
 * Bei einem Modul mit Quelle in diesem Repo (`standardQuelle: 'repo'`) liegen die Dateien aus data-interaktiv-dateien
 * unter build/ des Modulordners, sonst unter build/ der Quelle.
 *
 * Board-lokale Zusatzfolien (lokal.ts): content-lokal/<modul>/<name>/ (oder der Ordner von --lokal) kommt bei jedem
 * Import mit (am Ende der Gruppe, `lokal: true`, ohne Leitfaden). --nur-lokal baut nur diese Folien neu und fügt sie ins
 * vorhandene manifest.json ein, ohne die Quelle zu lesen: Folien der Quelle, Assets und Docs bleiben Byte für Byte, wie
 * sie sind.
 *
 * Treue-Check: Original und Fragment werden im Folienmaß gerendert und pixelweise verglichen (Anteil der Pixel mit
 * einer Kanaldifferenz über 16). Liegt eine Folie über 0,5 % oder fehlt beim Rendern eine Datei oder Schrift,
 * endet der Import mit Rückgabewert 1 und die letzte fertige Fassung des Kurses bleibt stehen (gab es noch keine, bleibt
 * das Ergebnis zum Nachsehen liegen). Mit --diff-ordner landet für jede solche Folie ein Bild (Original | Fragment | Unterschied) in diesem Ordner.
 * Mit --pictures <ordner> landet jede Folie in voller Größe als <slug>.png in diesem Ordner, so wie das Board sie zeigt,
 * dazu alle nebeneinander als overview-1.png, overview-2.png …
 */
import { execFileSync } from 'node:child_process'
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
	BoardContentManifest,
	ContentCourse,
	ContentFrame,
	ContentVerbinder,
	LeitfadenDatei,
} from '../../src/board/content/types'
import {
	dekodiert,
	FAKTOR,
	halteSeitenverhaeltnis,
	schreibeReferenzenUm,
	verkleinereBilder,
	type BildBericht,
	type Darstellung,
} from './bilder'
import {
	gruppenNamenVon,
	kursFrames,
	slugVon,
	wegeVon,
	type BoardJson,
	type QuellFrame,
} from './frames'
import { baueLeitfadenAusNotizen, pruefeNotizen } from './leitfaden-notizen'
import {
	leitfadenFeld,
	legeLeitfadenAb,
	OEFFENTLICH_DATEI,
	oeffentlichFehler,
} from './leitfaden-oeffentlich'
import {
	assetRootsOf,
	courseTable,
	guideSourceFor,
	loadAdapters,
	mergeFramesWith,
	videosWith,
	type GuideSource,
} from './adapter'
import { gruppenVon, leitfadenModus, modulKonfig } from './module'
import { otherRootFolder, writeCourseIndex } from './course-index'
import { baueFragment, ladeFolie } from './fragment'
import {
	baueKopiertexte,
	baueLinks,
	leseKopf,
	pruefeMarken,
	setzeAnker,
	type Kopf,
	type Marke,
	type Mass,
} from './marken'
import {
	kopiereDateien,
	leseSpieldatei,
	setzeInteraktiv,
	type InteraktivQuelle,
} from './interaktiv'
import { lokaleFrames, lokalerOrdner, mitLokalen, ohneDateien, pruefeLokaleFolie } from './lokal'
import {
	baueContentQuiz,
	leseQuizQuelle,
	normalisiereFarbe,
	pruefeQuizBereich,
	quizAusgabeDatei,
	quizDateienVon,
	setzeQuiz,
	zeichneQuizBereiche,
	type QuizGelesen,
} from './quiz'
import { boardHints, counterHint, readBoard, styleHints } from './board-source'
import { cutTextHints } from './cut-text'
import { qualityHints } from './slide-quality'
import { applyDrawnAreas, type DrawnArea } from './drawn-areas'
import {
	drawVideoAreas,
	videoFiles,
	videoStills,
	readSlideVideos,
	slideVideoEntries,
	writeSlideVideos,
	type SlideVideoSource,
} from './slide-video'
import { readModuleFonts } from './schriften'
import { docEintraege, type DateiKopie, type DocDatei } from './docs'
import {
	overviewSheets,
	abweichung,
	Renderer,
	startBrowser,
	unterschiedsbild,
	vorschau,
	VORSCHAU_KLEIN_BREITE,
	type RoherQuizBereich,
} from './render'
import { AssetSammler } from './urls'
import { checkPackFolder } from '../../server/content/check-pack'

const SKRIPT = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(SKRIPT, '../..')
/**
 * Wurzel der Ausgabe (public/board-content/, server/board-content/ und der Kursindex): das Repo; nur für Tests
 * (Import eines Beispielkurses aus einem temporären Ordner) mit BOARD_CONTENT_DIR woanders hin (dieselbe Variable
 * lässt die Server einen Inhaltsbaum lesen, siehe server/board/content-dir.ts; BOARD_CONTENT_ROOT ist der ältere Name
 * und gilt weiter). Schriften, Renderer und content-lokal/ kommen immer aus dem Repo.
 */
const AUSGABE_BASIS = process.env.BOARD_CONTENT_DIR ?? process.env.BOARD_CONTENT_ROOT
const AUSGABE_WURZEL = AUSGABE_BASIS ? resolve(AUSGABE_BASIS) : REPO

/** Wert eines Schalters mit Argument, `null` wenn er fehlt. */
function wertAus(argv: string[], name: string): string | null {
	const i = argv.indexOf(name)
	return i >= 0 && argv[i + 1] ? argv[i + 1] : null
}

/**
 * Kurs aus --modul (vor allem anderen gelesen: Ausgabe- und Quellpfade hängen daran); ohne Angabe der Standardkurs des
 * Kursindex (`default`, sonst der erste). Gibt es keinen Index, ist --modul Pflicht.
 */
function modulAusArgumenten(argv: string[]): string {
	const angegeben = wertAus(argv, '--modul')
	if (angegeben) return angegeben
	try {
		const index = JSON.parse(
			readFileSync(join(AUSGABE_WURZEL, 'server', 'board-content', 'courses.json'), 'utf8'),
		) as { courses?: { id: string; default?: boolean }[] }
		const standard = index.courses?.find((c) => c.default) ?? index.courses?.[0]
		if (standard) return standard.id
	} catch {
		// noch kein Index
	}
	console.error(
		'Aufruf: --modul <name> fehlt, und es gibt noch keinen Kursindex mit einem Standardkurs',
	)
	process.exit(2)
}

/** Adapter der Organisation (adapter.ts): adapters.local.ts, falls es sie gibt, und jedes `--adapter <datei>`. */
const ADAPTER = await loadAdapters(process.argv.slice(2), SKRIPT)
const QUELLE_ARGUMENT = wertAus(process.argv.slice(2), '--quelle')
/**
 * Wo `content-quellen/<kurs>/board.json` (oder `<--ordner>/board.json`) liegen darf: in der Quelle, sonst im Repo
 * (module.ts, modulKonfig); dazu die Tabelle der Adapter.
 */
const KONFIG = modulKonfig(
	modulAusArgumenten(process.argv.slice(2)),
	QUELLE_ARGUMENT ? [resolve(QUELLE_ARGUMENT), REPO] : [REPO],
	courseTable(ADAPTER),
	wertAus(process.argv.slice(2), '--ordner') ?? undefined,
)
const MODUL = KONFIG.name
const SEITENNAME = KONFIG.seitenname
const KANAL_SCHWELLE = 16
const GRENZWERT = 0.005
const PARALLEL = 4

const AUSGABE = join(AUSGABE_WURZEL, 'public', 'board-content', MODUL)
const BASIS_URL = `/board-content/${MODUL}/`
const ASSET_PRAEFIX = `${BASIS_URL}assets/`
/** Nur für Staff: unter server/, nicht public/ (nginx liefert public/ ohne Anmeldung aus). */
const LEITFADEN = join(AUSGABE_WURZEL, 'server', 'board-content', MODUL, 'leitfaden.json')
/** Public guide of a course that declares `leitfadenOeffentlich` (leitfaden-oeffentlich.ts): part of the pack. */
const LEITFADEN_OEFFENTLICH = join(AUSGABE, OEFFENTLICH_DATEI)
/** Leitfaden-Quelle des Adapters bei `leitfaden: 'adapter'` (adapter.ts), sonst nichts. */
const LEITFADEN_QUELLE: GuideSource | undefined =
	KONFIG.leitfaden === 'adapter' ? guideSourceFor(ADAPTER, KONFIG) : undefined
if (KONFIG.leitfaden === 'adapter' && !LEITFADEN_QUELLE) {
	console.error(
		`Kurs ${MODUL} hat \`leitfaden: 'adapter'\`, aber kein Adapter liefert eine Leitfaden-Quelle (--adapter <datei>)`,
	)
	process.exit(2)
}
/** Board-lokale Zusatzfolien (lokal.ts): content-lokal/<modul> im Repo oder der Ordner von --lokal. */
/** Ordner für die Folien als Bild in voller Größe (--pictures), zum Ansehen. */
const PICTURES = wertAus(process.argv.slice(2), '--pictures')
const LOKAL_ARGUMENT = wertAus(process.argv.slice(2), '--lokal')
const LOKAL = LOKAL_ARGUMENT ? resolve(LOKAL_ARGUMENT) : join(REPO, 'content-lokal', MODUL)

interface Folienstand {
	quellFrame: QuellFrame
	slug: string
	pfad: string
	mass: Mass
	kopf: Kopf
	fragment: string
	/** Zahl der Code-Elemente, die setzeAnker im Fragment verankert hat. */
	anker: number
	/** Interaktive Bereiche (data-interaktiv), nummeriert von setzeInteraktiv. */
	interaktiv: InteraktivQuelle[]
	/** Quiz-Bereiche (data-quiz), nummeriert von setzeQuiz, mit geprüfter Fragedatei. */
	quiz: { nr: number; gelesen: QuizGelesen }[]
	/** Videos auf der Folie (data-video), nummeriert von readSlideVideos. */
	videos: SlideVideoSource[]
	/** Zähler im Titelbalken („3 / 12“), falls die Folie einen hat. */
	zaehler?: string | null
	/** Quiz- und Video-Bereiche, die der Import selbst gezeichnet hat. */
	gezeichnet: DrawnArea[]
}

interface Treue {
	slug: string
	anteil: number
	fehlend: string[]
}

/** Aufruf für Kurse, deren Leitfaden aus Trainer-Notizen entsteht oder fehlt. */
function aufrufMitNotizen(): string {
	const ausRepo = KONFIG.standardQuelle === 'repo'
	const quelle = ausRepo ? '[--quelle <pfad>]' : '--quelle <pfad>'
	const leitfaden = KONFIG.leitfaden === 'notizen' ? ' [--nur-leitfaden [--pruefen]]' : ''
	return (
		`Aufruf: npm run board:content -- --modul ${MODUL} ${quelle} [--diff-ordner <pfad>] [--pictures <pfad>]${leitfaden}\n` +
		`(dort muss ${KONFIG.ordner}/board.json liegen${ausRepo ? '; ohne --quelle gilt dieses Repo' : ''})`
	)
}

function argumente(argv: string[]): {
	quelle: string
	diffOrdner: string | null
	nurLeitfaden: boolean
	pruefen: boolean
	nurLokal: boolean
} {
	const wert = (name: string) => {
		const i = argv.indexOf(name)
		return i >= 0 && argv[i + 1] ? resolve(argv[i + 1]) : null
	}
	if (argv.includes('--nur-lokal')) {
		return {
			quelle: '',
			diffOrdner: wert('--diff-ordner'),
			nurLeitfaden: false,
			pruefen: false,
			nurLokal: true,
		}
	}
	const quelle = wert('--quelle') ?? (KONFIG.standardQuelle === 'repo' ? REPO : null)
	const nurLeitfaden = argv.includes('--nur-leitfaden')
	const pruefen = argv.includes('--pruefen')
	const board = !!quelle && existsSync(join(quelle, KONFIG.ordner, 'board.json'))
	if (!LEITFADEN_QUELLE) {
		if (!quelle || !board) {
			console.error(aufrufMitNotizen())
			process.exit(2)
		}
		return { quelle, diffOrdner: wert('--diff-ordner'), nurLeitfaden, pruefen, nurLokal: false }
	}
	const leitfadenOrdner = !!quelle && existsSync(join(quelle, LEITFADEN_QUELLE.directory))
	if (!quelle || !leitfadenOrdner || !(board || nurLeitfaden || pruefen)) {
		const hinweis = LEITFADEN_QUELLE.setupHint ? `\n ${LEITFADEN_QUELLE.setupHint}` : ''
		console.error(
			`Aufruf: npm run board:content -- --modul ${MODUL} --quelle <pfad> [--diff-ordner <pfad>] [--nur-leitfaden [--pruefen]]\n` +
				`   oder: npm run board:content -- --modul ${MODUL} --nur-lokal [--diff-ordner <pfad>]\n` +
				`(dort müssen ${KONFIG.ordner}/board.json und ${LEITFADEN_QUELLE.label} ${LEITFADEN_QUELLE.directory}/ liegen, für --nur-leitfaden genügt Letzteres)${hinweis}`,
		)
		process.exit(2)
	}
	return { quelle, diffOrdner: wert('--diff-ordner'), nurLeitfaden, pruefen, nurLokal: false }
}

/** Nur lesende git-Abfragen an der Quelle. */
function git(quelle: string, ...args: string[]): string {
	return execFileSync('git', ['--no-optional-locks', '-C', quelle, ...args], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
	}).trim()
}

function repoUndCommit(quelle: string): { repo: string; commit: string } {
	const commit = git(quelle, 'rev-parse', 'HEAD')
	const repo = basename(dirname(resolve(quelle, git(quelle, 'rev-parse', '--git-common-dir'))))
	return { repo, commit }
}

function schreibe(datei: string, inhalt: string | Buffer): void {
	mkdirSync(dirname(datei), { recursive: true })
	writeFileSync(datei, inhalt)
}

function ordnerGroesse(ordner: string): number {
	return readdirSync(ordner, { withFileTypes: true }).reduce((summe, eintrag) => {
		const pfad = join(ordner, eintrag.name)
		return summe + (eintrag.isDirectory() ? ordnerGroesse(pfad) : statSync(pfad).size)
	}, 0)
}

function prozent(anteil: number): string {
	return `${(anteil * 100).toFixed(2).replace('.', ',')} %`
}

async function parallel<T, R>(
	liste: T[],
	anzahl: number,
	arbeit: (x: T) => Promise<R>,
): Promise<R[]> {
	const ergebnisse: R[] = new Array(liste.length)
	let naechste = 0
	const arbeiter = Array.from({ length: anzahl }, async () => {
		while (naechste < liste.length) {
			const i = naechste++
			ergebnisse[i] = await arbeit(liste[i])
		}
	})
	await Promise.all(arbeiter)
	return ergebnisse
}

/** Standbilder der Filme (MP4), die Folien im eigenen Ordner haben; ohne Film startet kein Browser. */
async function filmStandbilder(
	frames: QuellFrame[],
	modulOrdner: string,
): Promise<ReadonlyMap<string, string>> {
	const filme = videoFiles(
		frames
			.filter((frame) => !frame.lokal)
			.map((frame) => join(modulOrdner, frame.folie, 'folie.html'))
			.filter((file) => existsSync(file))
			.map((file) => ({ file, html: readFileSync(file, 'utf8') })),
	)
	if (filme.length === 0) return new Map()
	const browser = await startBrowser()
	try {
		return await videoStills(browser, filme)
	} finally {
		await browser.close()
	}
}

/** Lokale Folien liegen unter content-lokal/ und dürfen keine Dateien einbinden (lokal.ts). */
function baueFragmente(
	frames: QuellFrame[],
	modulOrdner: string,
	assets: AssetSammler | null,
	quelle?: string,
	standbilder?: ReadonlyMap<string, string>,
): Folienstand[] {
	return frames.map((quellFrame) => {
		const slug = slugVon(quellFrame.folie)
		const pfad = quellFrame.lokal
			? join(LOKAL, lokalerOrdner(quellFrame.folie), 'folie.html')
			: join(modulOrdner, quellFrame.folie, 'folie.html')
		const folie = ladeFolie(pfad)
		const kopf = leseKopf(folie.doc, pfad)
		const anker = setzeAnker(folie.doc, kopf.kopiertexte.length, pfad)
		const interaktiv = setzeInteraktiv(
			folie.doc,
			pfad,
			kopf.titel ?? quellFrame.titel ?? slug,
			quellFrame.lokal ? undefined : quelle,
		)
		if (quellFrame.lokal) pruefeLokaleFolie(pfad, interaktiv.length)
		const quiz = setzeQuiz(folie.doc, pfad).map(({ nr, datei }) => ({
			nr,
			gelesen: leseQuizQuelle(datei),
		}))
		const videos = readSlideVideos(folie.doc, pfad)
		const gezeichnet = [
			...zeichneQuizBereiche(
				folie.doc,
				quiz.map((q) => q.gelesen.datei),
				folie.mass.breite,
				pfad,
			),
			...drawVideoAreas(folie.doc, videos, standbilder),
		]
		applyDrawnAreas(folie.doc, gezeichnet)
		const adressen = quellFrame.lokal || !assets ? ohneDateien(pfad) : assets
		const fragment = baueFragment(folie, adressen)
		return {
			quellFrame,
			slug,
			pfad,
			mass: folie.mass,
			kopf,
			fragment,
			anker,
			interaktiv,
			quiz,
			videos,
			zaehler: folie.doc.querySelector('.bw-slide__meta')?.textContent,
			gezeichnet,
		}
	})
}

/** Datei eines interaktiven Bereichs im Ausgabeordner. */
function interaktivDatei(slug: string, nr: number): string {
	return `interaktiv/${slug}-${nr}.html`
}

/** Ordner der weiteren Dateien eines interaktiven Bereichs (nicht im Git). */
function interaktivOrdner(slug: string, nr: number): string {
	return `interaktiv/${slug}-${nr}/`
}

/**
 * Dateien der interaktiven Bereiche prüfen und nach interaktiv/ kopieren, weitere Dateien nach interaktiv/<slug>-<n>/.
 * Fehlende weitere Dateien stehen in `meldungen`.
 */
function schreibeInteraktiv(folien: Folienstand[]): { anzahl: number; meldungen: string[] } {
	let anzahl = 0
	const meldungen: string[] = []
	for (const f of folien) {
		for (const i of f.interaktiv) {
			schreibe(join(AUSGABE, interaktivDatei(f.slug, i.nr)), leseSpieldatei(i.datei))
			const fehlt = kopiereDateien(i, join(AUSGABE, interaktivOrdner(f.slug, i.nr)))
			meldungen.push(...fehlt.map((m) => `Interaktiver Bereich ${f.slug}-${i.nr}: ${m}`))
			anzahl++
		}
	}
	return { anzahl, meldungen }
}

/** Bereinigte Fragedateien der Quiz-Bereiche nach quiz/ schreiben; gibt die Zahl der Bereiche zurück. */
function schreibeQuiz(folien: Folienstand[]): number {
	let anzahl = 0
	for (const f of folien) {
		for (const q of f.quiz) {
			schreibe(join(AUSGABE, quizAusgabeDatei(f.slug, q.nr)), q.gelesen.json)
			anzahl++
		}
	}
	return anzahl
}

/** Bilder messen, verkleinern und die Fragmente auf die neuen Dateien umschreiben; dann die Fragmente schreiben. */
async function verkleinere(
	renderer: Renderer,
	folien: Folienstand[],
	assets: AssetSammler,
): Promise<BildBericht[]> {
	const darstellungen: Darstellung[] = (
		await parallel(folien, PARALLEL, (f) => renderer.bildDarstellungen(f.fragment, f.mass, f.slug))
	).flat()
	const { ersetzungen, verhaeltnisse, bilder } = await verkleinereBilder({
		assetsOrdner: join(AUSGABE, 'assets'),
		praefix: ASSET_PRAEFIX,
		dateien: assets.dateien,
		darstellungen,
	})
	for (const f of folien) {
		f.fragment = halteSeitenverhaeltnis(
			schreibeReferenzenUm(f.fragment, ersetzungen),
			verhaeltnisse,
		)
		schreibe(join(AUSGABE, 'slides', `${f.slug}.html`), f.fragment)
	}
	return bilder
}

function bildKennzahlen(bilder: BildBericht[]) {
	const summe = (f: (b: BildBericht) => number) => bilder.reduce((s, b) => s + f(b), 0)
	return {
		faktor: FAKTOR,
		anzahl: bilder.length,
		dekodiertVorher: summe((b) => dekodiert(b.vorher)),
		dekodiertNachher: summe((b) => dekodiert(b.nachher)),
		/** Zum Vergleich: alle Bilder genau im Mindestmaß (FAKTOR × dargestellt) statt in Halbierungen. */
		dekodiertMindestmass: summe((b) => dekodiert(b.mindestens ?? b.vorher)),
		dateiVorher: summe((b) => b.dateiVorher),
		dateiNachher: summe((b) => b.dateiNachher),
		nichtDargestellt: bilder.filter((b) => !b.dargestellt).map((b) => b.ziel),
		/** Nach dekodierter Größe vorher, absteigend. */
		liste: bilder,
	}
}

function mb(bytes: number): string {
	return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}

async function rendere(
	renderer: Renderer,
	folien: Folienstand[],
	diffOrdner: string | null,
	hinweise: string[] = [],
): Promise<{
	marken: Map<string, Marke[]>
	quizBereiche: Map<string, RoherQuizBereich[]>
	videoAreas: Map<string, number[][]>
	treue: Treue[]
}> {
	const marken = new Map<string, Marke[]>()
	const quizBereiche = new Map<string, RoherQuizBereich[]>()
	const videoAreas = new Map<string, number[][]>()
	let fertig = 0
	const treue = await parallel(folien, PARALLEL, async (f) => {
		const original = await renderer.original(f.pfad, f.mass, f.gezeichnet)
		const fragment = await renderer.fragment(f.fragment, f.mass, f.slug)
		marken.set(f.slug, pruefeMarken(original.marken, f.pfad))
		quizBereiche.set(f.slug, original.quizBereiche)
		videoAreas.set(f.slug, original.videoAreas)
		hinweise.push(
			...cutTextHints(f.quellFrame.folie, original.cut),
			...qualityHints(f.quellFrame.folie, original.quality),
		)
		schreibe(join(AUSGABE, 'thumbs', `${f.slug}.webp`), await vorschau(fragment.png))
		schreibe(
			join(AUSGABE, 'thumbs-s', `${f.slug}.webp`),
			await vorschau(fragment.png, VORSCHAU_KLEIN_BREITE),
		)
		if (PICTURES) schreibe(join(resolve(PICTURES), `${f.slug}.png`), fragment.png)
		const anteil = await abweichung(original.png, fragment.png, KANAL_SCHWELLE)
		const fehlend = [...new Set([...original.fehlend, ...fragment.fehlend])]
		if (diffOrdner && (anteil > GRENZWERT || fehlend.length)) {
			schreibe(
				join(diffOrdner, `${f.slug}.png`),
				await unterschiedsbild(original.png, fragment.png, KANAL_SCHWELLE),
			)
		}
		fertig++
		const stand = anteil > GRENZWERT || fehlend.length ? 'ABWEICHUNG' : 'ok'
		console.log(
			`[${fertig}/${folien.length}] ${stand} ${prozent(anteil)} ${f.slug}${fehlend.length ? ` fehlt: ${fehlend.join(', ')}` : ''}`,
		)
		return { slug: f.slug, anteil, fehlend }
	})
	if (PICTURES) {
		const sheets = await overviewSheets(
			folien.map((f) => readFileSync(join(resolve(PICTURES), `${f.slug}.png`))),
		)
		sheets.forEach((sheet, i) => schreibe(join(resolve(PICTURES), `overview-${i + 1}.png`), sheet))
	}
	return { marken, quizBereiche, videoAreas, treue }
}

function baueFrames(
	folien: Folienstand[],
	marken: Map<string, Marke[]>,
	quizBereiche: Map<string, RoherQuizBereich[]>,
	videoAreas: Map<string, number[][]>,
): { frames: ContentFrame[]; dateien: DocDatei[]; kopien: DateiKopie[] } {
	const dateien: DocDatei[] = []
	const kopien: DateiKopie[] = []
	const frames = folien.map(
		({ quellFrame: q, slug, pfad, mass, kopf, anker, interaktiv, quiz, videos }): ContentFrame => {
			const eigene = marken.get(slug) ?? []
			const code = eigene.filter((m) => m.art === 'code').length
			if (code !== anker) {
				throw new Error(
					`${pfad}: ${code} Code-Element(e) im Browser, aber ${anker} Anker im Fragment (data-miro="code")`,
				)
			}
			const bereiche = quizBereiche.get(slug) ?? []
			if (bereiche.length !== quiz.length) {
				throw new Error(
					`${pfad}: ${bereiche.length} Quiz-Bereich(e) im Browser, aber ${quiz.length} im Fragment (data-quiz)`,
				)
			}
			bereiche.forEach((b, i) =>
				pruefeQuizBereich(b.box, mass.breite, `${pfad}, Quiz-Bereich ${i + 1}`),
			)
			const eintraege = docEintraege(baueKopiertexte(kopf, eigene, pfad), slug, BASIS_URL)
			dateien.push(...eintraege.texte)
			kopien.push(...eintraege.kopien)
			const kopiertexte = eintraege.docs
			return {
				id: `frame:${q.frame}`,
				miroFrameId: q.frame,
				folie: q.folie,
				slug,
				gruppe: q.gruppe,
				titel: q.titel || kopf.titel || slug,
				x: q.x,
				y: q.y,
				w: q.breite,
				h: q.höhe,
				slide: {
					html: `${BASIS_URL}slides/${slug}.html`,
					thumb: `${BASIS_URL}thumbs/${slug}.webp`,
					thumbSmall: `${BASIS_URL}thumbs-s/${slug}.webp`,
					width: mass.breite,
					height: mass.hoehe,
				},
				links: baueLinks(kopf, eigene, q.breite / mass.breite, pfad),
				kopiertexte,
				elemente: [],
				...(interaktiv.length
					? {
							interaktiv: interaktiv.map(({ nr, titel, dateien, escImSpiel }) => ({
								nr,
								titel,
								url: BASIS_URL + interaktivDatei(slug, nr),
								...(dateien.length
									? {
											dateien: dateien.map(({ name, bytes }) => ({
												name,
												url: BASIS_URL + interaktivOrdner(slug, nr) + name,
												...(bytes !== undefined ? { bytes } : {}),
											})),
										}
									: {}),
								...(escImSpiel ? { escImSpiel: true as const } : {}),
							})),
						}
					: {}),
				...(videos.length
					? {
							slideVideos: slideVideoEntries(videos, videoAreas.get(slug) ?? [], {
								slug,
								baseUrl: BASIS_URL,
								scale: q.breite / mass.breite,
								slide: pfad,
							}),
						}
					: {}),
				...(quiz.length
					? {
							quiz: quiz.map(({ nr, gelesen }, i) =>
								baueContentQuiz(
									nr,
									gelesen,
									slug,
									BASIS_URL,
									bereiche[i]!.box as [number, number, number, number],
									q.breite / mass.breite,
									{
										akzent: normalisiereFarbe(bereiche[i]!.akzent),
										akzentDunkel: normalisiereFarbe(bereiche[i]!.akzentDunkel),
									},
								),
							),
						}
					: {}),
				...(q.lokal ? { lokal: true as const } : {}),
			}
		},
	)
	return { frames, dateien, kopien }
}

/** Dateien zum Herunterladen unverändert (Byte für Byte) in den Ausgabeordner kopieren. */
function kopiereDateienZumHerunterladen(kopien: DateiKopie[]): void {
	for (const { datei, quelle } of kopien) {
		mkdirSync(dirname(join(AUSGABE, datei)), { recursive: true })
		copyFileSync(quelle, join(AUSGABE, datei))
	}
}

/** Folienordner, die board.json bewusst ohne Leitfaden führt (`"leitfaden": false`). */
function ohneLeitfaden(quelle: string): Set<string> {
	const board = JSON.parse(
		readFileSync(join(quelle, KONFIG.ordner, 'board.json'), 'utf8'),
	) as BoardJson
	return new Set(board.frames.filter((f) => f.leitfaden === false).map((f) => f.folie))
}

/** Does board.json declare the trainer guide public (`leitfadenOeffentlich` or `guide: "public"`)? */
function istOeffentlich(board: Pick<BoardJson, 'leitfadenOeffentlich' | 'guide'>): boolean {
	return board.leitfadenOeffentlich === true || board.guide === 'public'
}

/** Does board.json declare the trainer guide public? A source without board.json: no. */
function leitfadenOeffentlich(quelle: string): boolean {
	const datei = join(quelle, KONFIG.ordner, 'board.json')
	if (!existsSync(datei)) return false
	return istOeffentlich(JSON.parse(readFileSync(datei, 'utf8')) as BoardJson)
}

/** The `course` block of the manifest (course index): configuration of the course plus the guide mode. */
function kursFeld(oeffentlich: boolean): ContentCourse {
	return {
		order: KONFIG.order,
		guide: leitfadenModus(KONFIG, oeffentlich),
		...(KONFIG.rootFolder ? { rootFolder: true as const } : {}),
		...(KONFIG.default ? { default: true as const } : {}),
	}
}

/** Refuses a second course with `rootFolder` before anything is built (the server accepts at most one). */
function pruefeRootFolder(): string | null {
	if (!KONFIG.rootFolder) return null
	const anderer = otherRootFolder(AUSGABE_WURZEL, MODUL)
	return anderer
		? `Fehler: Kurs ${anderer} hat schon rootFolder; höchstens ein Kurs darf seine Boards im Raumordner haben.`
		: null
}

/**
 * --nur-index: setzt nur den Block `course` im Manifest des Kurses (aus module.ts bzw. board.json, Leitfaden-Modus aus
 * dem Manifest) und baut den Kursindex neu. Rendert nichts, liest die Quelle nicht, ändert keine Folie.
 */
function nurIndex(): number {
	const datei = join(AUSGABE, 'manifest.json')
	const vorhanden = JSON.parse(readFileSync(datei, 'utf8')) as BoardContentManifest
	const fehler = pruefeRootFolder()
	if (fehler) {
		console.log(fehler)
		return 1
	}
	const neu: Record<string, unknown> = {}
	for (const [schluessel, wert] of Object.entries(vorhanden)) {
		if (schluessel === 'course') continue
		neu[schluessel] = wert
		if (schluessel === 'page') neu.course = kursFeld(vorhanden.leitfaden?.oeffentlich === true)
	}
	schreibe(datei, JSON.stringify(neu, null, '\t') + '\n')
	schreibeKursindex()
	return 0
}

/** Rebuilds the course index from all manifests and writes both files. */
function schreibeKursindex(): void {
	const index = writeCourseIndex(AUSGABE_WURZEL)
	console.log(`\nKursindex: ${index.courses.map((c) => c.id).join(', ')}`)
}

/**
 * Leitfaden lesen, zuordnen und schreiben: aus den leitfaden.md der Folienordner oder (Kurs mit `leitfaden: 'adapter'`)
 * aus der Leitfaden-Quelle des Adapters; 1 bei Fehlern (Datei steht trotzdem da), sonst 0.
 */
function leitfaden(
	quelle: string,
	frames: ContentFrame[],
	info: { repo: string; commit: string },
	gruppenNamen?: Record<string, string>,
	oeffentlich = false,
): number {
	const fehlerOeffentlich = oeffentlichFehler(MODUL, KONFIG.leitfaden, oeffentlich)
	if (fehlerOeffentlich) {
		console.log(`Fehler: ${fehlerOeffentlich}`)
		return 1
	}
	if (KONFIG.leitfaden === 'keiner') {
		console.log(
			`\nLeitfaden: Modul ${MODUL} hat keinen (module.ts), keine leitfaden.json geschrieben`,
		)
		return 0
	}
	const notizen = !LEITFADEN_QUELLE
	const ordner = join(quelle, LEITFADEN_QUELLE ? LEITFADEN_QUELLE.directory : KONFIG.ordner)
	const importiertAm = new Date().toISOString()
	const { datei, fehler, warnungen, gelesen, herkunft } = LEITFADEN_QUELLE
		? LEITFADEN_QUELLE.build({ directory: ordner, modul: MODUL, frames, info, importiertAm })
		: {
				...baueLeitfadenAusNotizen({
					modulOrdner: ordner,
					modul: MODUL,
					frames,
					ohneLeitfaden: ohneLeitfaden(quelle),
					quelle: { ...info, handbuch: KONFIG.ordner, importiertAm },
					gruppenNamen,
				}),
				herkunft: '',
			}
	if (!gelesen.kapitel) {
		for (const f of fehler) console.log(`Fehler: ${f}`)
		console.log(`Leitfaden nicht geschrieben, ${LEITFADEN} bleibt unverändert.`)
		return 1
	}
	const text = JSON.stringify(datei, null, '\t') + '\n'
	const ziel = legeLeitfadenAb({
		ausgabe: AUSGABE,
		serverDatei: LEITFADEN,
		oeffentlich,
		text,
	})
	const woher = notizen ? `${gelesen.kapitel} Trainer-Notizen aus ${ordner}` : herkunft
	console.log(
		`\nLeitfaden: ${datei.folien.length} von ${frames.filter((f) => !f.lokal).length} Frames zugeordnet (${woher}) → ${ziel} (${mb(Buffer.byteLength(text))})`,
	)
	for (const w of warnungen) console.log(`Warnung: ${w}`)
	for (const f of fehler) console.log(`Fehler: ${f}`)
	return fehler.length ? 1 : 0
}

/** Nur vergleichen: 0, wenn Leitfaden-Quelle bzw. Trainer-Notizen zu den Prüfsummen in leitfaden.json passen, sonst 1. */
function pruefe(quelle: string): number {
	const oeffentlich = leitfadenOeffentlich(quelle)
	const gespeichertPfad = oeffentlich ? LEITFADEN_OEFFENTLICH : LEITFADEN
	if (KONFIG.leitfaden === 'keiner') {
		console.log(`Modul ${MODUL} hat keinen Leitfaden (module.ts), nichts zu prüfen`)
		return 0
	}
	const notizen = !LEITFADEN_QUELLE
	const ordner = join(quelle, LEITFADEN_QUELLE ? LEITFADEN_QUELLE.directory : KONFIG.ordner)
	const gespeichert = JSON.parse(readFileSync(gespeichertPfad, 'utf8')) as LeitfadenDatei
	const was = LEITFADEN_QUELLE ? LEITFADEN_QUELLE.label : 'Trainer-Notizen'
	let meldungen: string[]
	if (notizen) {
		const manifest = JSON.parse(
			readFileSync(join(AUSGABE, 'manifest.json'), 'utf8'),
		) as BoardContentManifest
		const folien = manifest.frames.filter((f) => !f.lokal).map((f) => f.folie)
		meldungen = pruefeNotizen(ordner, gespeichert, folien)
	} else meldungen = LEITFADEN_QUELLE!.check(ordner, gespeichert)
	const stand = `${relative(REPO, gespeichertPfad)} (Import vom ${gespeichert.quelle?.importiertAm ?? '?'})`
	if (!meldungen.length) {
		const anzahl = Object.keys(gespeichert.quelle.dateien).length
		console.log(
			`${was} unverändert gegenüber ${stand}: ${anzahl} ${LEITFADEN_QUELLE ? LEITFADEN_QUELLE.unit : 'Notizen'} in ${ordner}`,
		)
		return 0
	}
	console.log(`${was} geändert gegenüber ${stand}:`)
	for (const m of meldungen) console.log(`  ${m}`)
	const befehl = LEITFADEN_QUELLE
		? LEITFADEN_QUELLE.importCommand(quelle)
		: `./node_modules/.bin/tsx scripts/board-content/import.ts --modul ${MODUL} --nur-leitfaden`
	console.log(`\nNeu importieren und committen:\n  ${befehl}`)
	return 1
}

/** Abschnitt `lokal` im import-bericht.json: Treue der lokalen Zusatzfolien. */
function lokalBericht(erzeugtAm: string, treue: Treue[]) {
	return { erzeugtAm, ordner: relative(REPO, LOKAL), folien: treue }
}

/** Dateien einer Folie im Ausgabeordner: Fragment, Vorschaubilder, Kopiertexte. */
function dateienVon(frame: ContentFrame): string[] {
	return [
		join(AUSGABE, 'slides', `${frame.slug}.html`),
		join(AUSGABE, 'thumbs', `${frame.slug}.webp`),
		join(AUSGABE, 'thumbs-s', `${frame.slug}.webp`),
		...frame.kopiertexte
			.filter((d) => d.url.startsWith(BASIS_URL))
			.map((d) => join(AUSGABE, d.url.slice(BASIS_URL.length))),
		...quizDateienVon(frame, AUSGABE, BASIS_URL),
		...(frame.slideVideos ?? [])
			.flatMap((v) => [v.url, v.subtitles])
			.filter((url) => url?.startsWith(BASIS_URL))
			.map((url) => join(AUSGABE, url!.slice(BASIS_URL.length))),
	]
}

/**
 * --nur-lokal: nur die lokalen Zusatzfolien neu bauen (Fragment, Treue-Check, Vorschaubilder, Kopiertexte) und ins
 * vorhandene manifest.json einsortieren. Die Quelle wird nicht gelesen; Frames der Quelle, ihre Dateien, Assets und
 * der Abschnitt `quelle` bleiben unverändert. Im import-bericht.json ändern sich nur `frames` und `lokal`.
 */
async function nurLokaleFolien(diffOrdner: string | null): Promise<number> {
	const manifestPfad = join(AUSGABE, 'manifest.json')
	const vorhanden = JSON.parse(readFileSync(manifestPfad, 'utf8')) as BoardContentManifest
	const ausQuelle = vorhanden.frames.filter((f) => !f.lokal)
	for (const alt of vorhanden.frames.filter((f) => f.lokal)) {
		for (const datei of dateienVon(alt)) rmSync(datei, { force: true })
	}
	const gruppen = KONFIG.gruppen ?? [...new Set(ausQuelle.map((f) => f.gruppe))]
	const folien = baueFragmente(lokaleFrames(LOKAL, gruppen), '', null)
	for (const f of folien) schreibe(join(AUSGABE, 'slides', `${f.slug}.html`), f.fragment)
	schreibeQuiz(folien)
	for (const f of folien) writeSlideVideos(f.videos, f.slug, AUSGABE)
	const renderer = await Renderer.start(
		join(REPO, 'public'),
		vorhanden.schriften,
		join(AUSGABE_WURZEL, 'public'),
	)
	let gerendert: Awaited<ReturnType<typeof rendere>>
	try {
		gerendert = await rendere(renderer, folien, diffOrdner)
	} finally {
		await renderer.close()
	}
	const {
		frames: lokale,
		dateien,
		kopien,
	} = baueFrames(folien, gerendert.marken, gerendert.quizBereiche, gerendert.videoAreas)
	for (const { datei, text } of dateien) schreibe(join(AUSGABE, datei), text)
	kopiereDateienZumHerunterladen(kopien)
	const manifest: BoardContentManifest = {
		...vorhanden,
		frames: mitLokalen(ausQuelle, lokale, gruppen),
	}
	schreibe(manifestPfad, JSON.stringify(manifest, null, '\t') + '\n')

	const berichtPfad = join(AUSGABE, 'import-bericht.json')
	const bericht = JSON.parse(readFileSync(berichtPfad, 'utf8')) as Record<string, unknown>
	bericht.frames = manifest.frames.length
	bericht.lokal = lokalBericht(new Date().toISOString(), gerendert.treue)
	schreibe(berichtPfad, JSON.stringify(bericht, null, '\t') + '\n')

	console.log(
		`\nLokale Zusatzfolien: ${lokale.length} aus ${LOKAL} (${lokale.map((f) => `${f.slug} in ${f.gruppe}`).join(', ') || 'keine'}), Manifest jetzt ${manifest.frames.length} Frames`,
	)
	const verfehlt = gerendert.treue.filter((t) => t.anteil > GRENZWERT || t.fehlend.length)
	for (const t of verfehlt)
		console.log(
			`  verfehlt: ${prozent(t.anteil)} ${t.slug}${t.fehlend.length ? ` fehlt: ${t.fehlend.join(', ')}` : ''}`,
		)
	if (!pruefePaket()) return 1
	return verfehlt.length ? 1 : 0
}

/** Paketprüfung (server/content/): Der Import schreibt nichts, was die Allowlist der Folien nicht zulässt. */
function pruefePaket(): boolean {
	const findings = checkPackFolder(MODUL, AUSGABE, existsSync(LEITFADEN) ? LEITFADEN : null)
	if (!findings.length) return true
	console.log(`\nPaketprüfung: ${findings.length} Verstoß/Verstöße gegen die Allowlist:`)
	const { frames } = JSON.parse(
		readFileSync(join(AUSGABE, 'manifest.json'), 'utf8'),
	) as BoardContentManifest
	for (const f of findings) {
		// The checked file is generated: name the slide it comes from
		const frame = frames.find((frame) => frame.slide.html.endsWith(`/${f.file}`))
		const source = frame ? ` (from ${frame.folie}/folie.html)` : ''
		console.log(`  ${f.rule}  ${f.file}${f.line ? `:${f.line}` : ''}${source}  ${f.detail}`)
	}
	return false
}

/**
 * Eigenes Aussehen des Moduls aus board.json fürs Manifest: Anzeigenamen der Gruppen und eigene Schriften (schriften.ts);
 * nur die Angaben, die board.json macht.
 */
function aussehenVon(
	board: BoardJson,
	gruppen: string[],
	modulOrdner: string,
): Pick<BoardContentManifest, 'gruppenNamen' | 'schriften'> {
	const gruppenNamen = gruppenNamenVon(board, gruppen)
	const schriften = board.schriften
		? readModuleFonts(join(modulOrdner, board.schriften), join(REPO, 'public'))
		: []
	return {
		...(gruppenNamen ? { gruppenNamen } : {}),
		...(schriften.length ? { schriften } : {}),
	}
}

function median(werte: number[]): number {
	const s = [...werte].sort((a, b) => a - b)
	const m = Math.floor(s.length / 2)
	return s.length === 0 ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Voller Import: Die letzte fertige Fassung des Kurses bleibt liegen, bis die neue fertig ist. Scheitert der Import,
 * kommt sie zurück, das Board zeigt also weiter die alten Folien statt „nicht ladbar“.
 */
async function mitRueckfall(bauen: () => Promise<number>): Promise<number> {
	const alt = join(dirname(AUSGABE), `.${MODUL}.previous`)
	// Rest eines abgebrochenen Laufs: die alte Fassung gilt
	if (existsSync(alt)) {
		rmSync(AUSGABE, { recursive: true, force: true })
		renameSync(alt, AUSGABE)
	}
	const gabEs = existsSync(join(AUSGABE, 'manifest.json'))
	const guide = existsSync(LEITFADEN) ? readFileSync(LEITFADEN) : null
	if (gabEs) renameSync(AUSGABE, alt)
	else rmSync(AUSGABE, { recursive: true, force: true })
	let code = 1
	try {
		code = await bauen()
		return code
	} finally {
		if (gabEs && code !== 0) {
			rmSync(AUSGABE, { recursive: true, force: true })
			renameSync(alt, AUSGABE)
			if (guide) writeFileSync(LEITFADEN, guide)
			else rmSync(LEITFADEN, { force: true })
			schreibeKursindex()
			console.log('\nThe import failed. The board keeps showing the last version that worked.')
		} else rmSync(alt, { recursive: true, force: true })
	}
}

async function main(): Promise<number> {
	if (process.argv.includes('--nur-index')) return nurIndex()
	const { quelle, diffOrdner, nurLeitfaden, pruefen, nurLokal } = argumente(process.argv.slice(2))
	if (nurLokal) return nurLokaleFolien(diffOrdner)
	if (pruefen) return pruefe(quelle)
	if (nurLeitfaden) {
		const vorhanden = JSON.parse(
			readFileSync(join(AUSGABE, 'manifest.json'), 'utf8'),
		) as BoardContentManifest
		let info = { repo: basename(quelle), commit: '' }
		try {
			info = repoUndCommit(quelle)
		} catch {
			console.log(`Hinweis: ${quelle} ist kein git-Repo, commit bleibt leer`)
		}
		// The manifest names a public guide; it is kept in step with board.json here as well
		const oeffentlich = leitfadenOeffentlich(quelle)
		if (oeffentlich) vorhanden.leitfaden = leitfadenFeld(MODUL)
		else delete vorhanden.leitfaden
		vorhanden.course = kursFeld(oeffentlich)
		schreibe(join(AUSGABE, 'manifest.json'), JSON.stringify(vorhanden, null, '\t') + '\n')
		schreibeKursindex()
		return leitfaden(quelle, vorhanden.frames, info, vorhanden.gruppenNamen, oeffentlich)
	}
	return mitRueckfall(() => vollerImport(quelle, diffOrdner))
}

async function vollerImport(quelle: string, diffOrdner: string | null): Promise<number> {
	const modulOrdner = join(quelle, KONFIG.ordner)
	// Dateien aus data-interaktiv-dateien: build/ des Modulordners, wenn die Quelle dieses Repo ist, sonst build/ der Quelle
	const dateienQuelle = KONFIG.standardQuelle === 'repo' ? modulOrdner : quelle
	const board = readBoard(modulOrdner, KONFIG.gruppen, dateienQuelle)
	const oeffentlich = istOeffentlich(board)
	const fehlerOeffentlich = oeffentlichFehler(MODUL, KONFIG.leitfaden, oeffentlich)
	if (fehlerOeffentlich) {
		console.log(`Fehler: ${fehlerOeffentlich}`)
		return 1
	}
	const fehlerRoot = pruefeRootFolder()
	if (fehlerRoot) {
		console.log(fehlerRoot)
		return 1
	}
	const gruppen = gruppenVon(KONFIG, board)
	const aussehen = aussehenVon(board, gruppen, modulOrdner)
	const assetOrdner = assetRootsOf(ADAPTER, quelle)
	const hinweise: string[] = boardHints(modulOrdner, board.frames, board.leftOut)
	// Ohne git (als ZIP heruntergeladen, eigener Ordner) geht der Import genauso, nur ohne Angabe des Commits.
	let repo = basename(quelle)
	let commit = ''
	let offen = ''
	try {
		;({ repo, commit } = repoUndCommit(quelle))
		offen = git(
			quelle,
			'status',
			'--porcelain',
			'--',
			KONFIG.ordner,
			...assetOrdner.map((w) => relative(quelle, w.ordner)),
		)
	} catch {
		// kein git-Repo, kein Commit oder kein git installiert
	}
	if (offen && KONFIG.standardQuelle !== 'repo')
		hinweise.push(
			`Quelle hat nicht committete Änderungen, commit ${commit.slice(0, 7)} beschreibt den Stand nicht genau:\n${offen}`,
		)

	const quellFrames = mitLokalen(kursFrames(board, gruppen), lokaleFrames(LOKAL, gruppen), gruppen)
	const assets = new AssetSammler({
		modul: modulOrdner,
		praefix: `${BASIS_URL}assets/`,
		weitere: assetOrdner,
	})
	mkdirSync(AUSGABE, { recursive: true })

	const standbilder = await filmStandbilder(quellFrames, modulOrdner)
	const folien = baueFragmente(quellFrames, modulOrdner, assets, dateienQuelle, standbilder)
	const kursFolien = quellFrames.filter((f) => !f.lokal)
	for (const f of folien) {
		const css = /<style>([\s\S]*?)<\/style>/.exec(f.fragment)?.[1] ?? ''
		hinweise.push(...styleHints(css, f.quellFrame.folie))
		if (!f.quellFrame.lokal) hinweise.push(...counterHint(f.quellFrame, f.zaehler, kursFolien))
	}
	const { anzahl: interaktivAnzahl, meldungen: interaktivMeldungen } = schreibeInteraktiv(folien)
	hinweise.push(...interaktivMeldungen)
	const quizAnzahl = schreibeQuiz(folien)
	for (const f of folien) writeSlideVideos(f.videos, f.slug, AUSGABE)
	for (const [datei, ziel] of assets.dateien) {
		mkdirSync(dirname(join(AUSGABE, 'assets', ziel)), { recursive: true })
		copyFileSync(datei, join(AUSGABE, 'assets', ziel))
	}
	const renderer = await Renderer.start(
		join(REPO, 'public'),
		aussehen.schriften,
		join(AUSGABE_WURZEL, 'public'),
	)
	let bilder: BildBericht[]
	let gerendert: Awaited<ReturnType<typeof rendere>>
	try {
		bilder = await verkleinere(renderer, folien, assets)
		gerendert = await rendere(renderer, folien, diffOrdner, hinweise)
	} finally {
		await renderer.close()
	}
	const { marken, treue } = gerendert

	const gebaut = baueFrames(folien, marken, gerendert.quizBereiche, gerendert.videoAreas)
	const { kopien } = gebaut
	let { frames, dateien } = gebaut
	let docsZusatz: Record<string, number> = {}
	let verbinder: ContentVerbinder[] = []
	const zusatz = mergeFramesWith(ADAPTER, {
		modul: MODUL,
		ausgabe: AUSGABE,
		basisUrl: BASIS_URL,
		frames,
	})
	if (zusatz) {
		frames = zusatz.frames
		dateien = [...dateien, ...zusatz.dateien]
		docsZusatz = zusatz.docsBericht ?? {}
		verbinder = zusatz.verbinder
		hinweise.push(...zusatz.hinweise)
	}
	const zusatzDocs = Object.values(docsZusatz).reduce((summe, n) => summe + n, 0)
	for (const { datei, text } of dateien) schreibe(join(AUSGABE, datei), text)
	kopiereDateienZumHerunterladen(kopien)
	const videos = await videosWith(ADAPTER, {
		quelle,
		konfig: KONFIG,
		frames,
		ausgabe: AUSGABE,
		basisUrl: BASIS_URL,
	})
	frames = videos.frames
	const { wege, hinweise: wegHinweise } = wegeVon(board, new Set(frames.map((f) => f.id)))
	hinweise.push(...wegHinweise)

	const manifest: BoardContentManifest = {
		version: 1,
		modul: MODUL,
		quelle: {
			repo,
			commit,
			boardAbgeglichenAm: board.abgeglichen_am,
			importiertAm: new Date().toISOString(),
		},
		page: { id: `page:${MODUL}`, name: SEITENNAME },
		course: kursFeld(oeffentlich),
		frames,
	}
	if (verbinder.length) manifest.verbinder = verbinder
	if (wege.length) manifest.wege = wege
	Object.assign(manifest, aussehen)
	if (oeffentlich) manifest.leitfaden = leitfadenFeld(MODUL)
	schreibe(join(AUSGABE, 'manifest.json'), JSON.stringify(manifest, null, '\t') + '\n')
	schreibeKursindex()

	const lokaleSlugs = new Set(frames.filter((f) => f.lokal).map((f) => f.slug))
	const quellTreue = treue.filter((t) => !lokaleSlugs.has(t.slug))
	const verfehlt = treue.filter((t) => t.anteil > GRENZWERT || t.fehlend.length)
	const bericht = {
		erzeugtAm: manifest.quelle.importiertAm,
		quelle: { repo, commit, sauber: !offen },
		frames: frames.length,
		assets: assets.dateien.size,
		docs: { quelle: dateien.length - zusatzDocs, ...docsZusatz, dateien: kopien.length },
		verbinder: verbinder.length,
		wege: wege.length,
		interaktiv: interaktivAnzahl,
		quiz: quizAnzahl,
		videos: { uebernommen: videos.uebernommen, meldungen: videos.meldungen },
		bilder: bildKennzahlen(bilder),
		treue: {
			kanalSchwelle: KANAL_SCHWELLE,
			grenzwert: GRENZWERT,
			median: median(quellTreue.map((t) => t.anteil)),
			max: Math.max(0, ...quellTreue.map((t) => t.anteil)),
			verfehlt: verfehlt.filter((t) => !lokaleSlugs.has(t.slug)),
			folien: quellTreue,
		},
		lokal: lokalBericht(
			manifest.quelle.importiertAm,
			treue.filter((t) => lokaleSlugs.has(t.slug)),
		),
		hinweise,
		/** Größe des Ausgabeordners ohne diesen Bericht. */
		bytes: ordnerGroesse(AUSGABE),
	}
	schreibe(join(AUSGABE, 'import-bericht.json'), JSON.stringify(bericht, null, '\t') + '\n')

	console.log(
		`\nQuelle ${repo}${commit ? `@${commit.slice(0, 7)}` : ''}${board.abgeglichen_am ? `, Board abgeglichen am ${board.abgeglichen_am}` : ''}`,
	)
	console.log(
		`Frames: ${frames.length}, Assets: ${assets.dateien.size}, Docs: ${dateien.length}${Object.entries(
			docsZusatz,
		)
			.map(([art, n]) => ` (davon ${art}: ${n})`)
			.join(
				'',
			)}, Dateien zum Herunterladen: ${kopien.length}, interaktive Bereiche: ${interaktivAnzahl}, Quiz-Bereiche: ${quizAnzahl}, Videos auf Folien: ${folien.reduce((n, f) => n + f.videos.length, 0)}, Folgen von Paarfolien (Weichen): ${wege.length}`,
	)
	if (videos.uebernommen.length || videos.meldungen.length)
		console.log(
			`Videos: ${videos.uebernommen.length} übernommen${videos.uebernommen.length ? ` (${videos.uebernommen.join(', ')})` : ''}`,
		)
	for (const m of videos.meldungen) console.log(`  ${m}`)
	console.log(`Ausgabe: ${AUSGABE} (${mb(bericht.bytes)})`)
	const b = bericht.bilder
	console.log(
		`Bilder: ${b.anzahl}, dekodiert ${mb(b.dekodiertVorher)} → ${mb(b.dekodiertNachher)} (genau ${FAKTOR}× dargestellt wären ${mb(b.dekodiertMindestmass)}), Dateien ${mb(b.dateiVorher)} → ${mb(b.dateiNachher)}`,
	)
	for (const x of b.liste.slice(0, 5))
		console.log(
			`  ${x.vorher.w}×${x.vorher.h} → ${x.nachher.w}×${x.nachher.h} (dargestellt ${x.dargestellt ? `${x.dargestellt.w}×${x.dargestellt.h}` : '–'}) ${x.ziel}`,
		)
	console.log(
		`Treue: Median ${prozent(bericht.treue.median)}, Max ${prozent(bericht.treue.max)}, Grenzwert ${prozent(GRENZWERT)}`,
	)
	for (const hinweis of hinweise) console.log(`Hinweis: ${hinweis}`)
	const leitfadenCode = leitfaden(
		quelle,
		frames,
		{ repo, commit },
		aussehen.gruppenNamen,
		oeffentlich,
	)
	if (!pruefePaket()) return 1
	if (verfehlt.length) {
		console.log(`\n${verfehlt.length} Folie(n) verfehlen den Treue-Check:`)
		for (const t of verfehlt)
			console.log(
				`  ${prozent(t.anteil)} ${t.slug}${t.fehlend.length ? ` fehlt: ${t.fehlend.join(', ')}` : ''}`,
			)
		return 1
	}
	return leitfadenCode
}

main().then(
	(code) => process.exit(code),
	(fehler: unknown) => {
		console.error(fehler instanceof Error ? fehler.stack : fehler)
		process.exit(1)
	},
)
