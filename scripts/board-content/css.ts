/**
 * CSS einer Folie für das Shadow-DOM-Fragment umbauen.
 *
 * Eigener Tokenizer nach CSS Syntax Level 3 (vereinfacht), verlustfrei: Jedes Token trägt seinen Quelltext,
 * zusammengesetzt ergibt sich das Stylesheet unverändert. Umgeschrieben werden nur gezielte Stellen:
 * `@font-face` fällt weg, in Selektoren wird `:root` zu `:host` und `html`/`body` zu `.folie`, jede `url()`
 * läuft durch den übergebenen Umschreiber. Kommentare, Zeichenketten, Klassen und Attribute bleiben unberührt.
 */
import { tokenisiere, type Token, type TokenArt } from '../../server/content/css-tokenizer'

/** Der Tokenizer liegt unter server/content/ und wird hier wieder ausgegeben, damit Importe unverändert bleiben. */
export { tokenisiere, type Token, type TokenArt }

export type UrlUmschreiber = (url: string) => string

function maskiere(adresse: string, quote: string): string {
	return (
		quote + adresse.replace(/\\/g, '\\\\').replace(new RegExp(quote, 'g'), '\\' + quote) + quote
	)
}

/** Rohtext der Token, jede url() durch den Umschreiber geschickt. */
function rohMitUrls(tokens: Token[], url: UrlUmschreiber): string {
	let aus = ''
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i]
		if (t.art === 'url') {
			const neu = url(t.wert)
			aus += neu === t.wert ? t.roh : `url(${maskiere(neu, '"')})`
		} else if (t.art === 'string' && istUrlArgument(tokens, i)) {
			const neu = url(t.wert)
			aus += neu === t.wert ? t.roh : maskiere(neu, t.roh[0])
		} else {
			aus += t.roh
		}
	}
	return aus
}

/** Steht die Zeichenkette bei i als Argument von url("…")? */
function istUrlArgument(tokens: Token[], i: number): boolean {
	let j = i - 1
	while (j >= 0 && tokens[j].art === 'ws') j--
	return j >= 0 && tokens[j].art === 'function' && tokens[j].wert.toLowerCase() === 'url'
}

const OEFFNEND: Partial<Record<TokenArt, TokenArt>> = {
	'(': ')',
	function: ')',
	'[': ']',
	'{': '}',
}

/** Index des Tokens, das die bei i geöffnete Klammer schließt (oder das Ende). */
function schliessendes(tokens: Token[], i: number): number {
	const stapel: TokenArt[] = [OEFFNEND[tokens[i].art]!]
	for (let j = i + 1; j < tokens.length; j++) {
		const art = tokens[j].art
		if (OEFFNEND[art]) stapel.push(OEFFNEND[art]!)
		else if (art === stapel[stapel.length - 1]) {
			stapel.pop()
			if (stapel.length === 0) return j
		}
	}
	return tokens.length
}

interface Abschnitt {
	/** Token vor dem Block bzw. bis zum Semikolon (ohne). */
	prelude: Token[]
	/** Inhalt des {}-Blocks, null ohne Block. */
	block: Token[] | null
	/** Rohtext des Abschlusses (';' oder ''), wenn kein Block. */
	abschluss: string
	weiter: number
}

/** Liest ab i bis zum ersten { oder ; auf oberster Ebene. */
function leseAbschnitt(tokens: Token[], i: number): Abschnitt {
	for (let j = i; j < tokens.length; j++) {
		const art = tokens[j].art
		if (art === '{') {
			const ende = schliessendes(tokens, j)
			return {
				prelude: tokens.slice(i, j),
				block: tokens.slice(j + 1, ende),
				abschluss: '',
				weiter: ende + 1,
			}
		}
		if (art === ';') {
			return { prelude: tokens.slice(i, j), block: null, abschluss: ';', weiter: j + 1 }
		}
		if (art === '(' || art === '[' || art === 'function') j = schliessendes(tokens, j)
	}
	return { prelude: tokens.slice(i), block: null, abschluss: '', weiter: tokens.length }
}

const TYPPOSITION_DAVOR = new Set<TokenArt>(['ws', 'comment', ',', '(', 'function'])

/** Steht das Token bei i dort, wo ein Typselektor stehen kann (Anfang eines zusammengesetzten Selektors)? */
function inTypposition(tokens: Token[], i: number): boolean {
	const davor = tokens[i - 1]
	if (!davor) return true
	if (TYPPOSITION_DAVOR.has(davor.art)) return true
	return davor.art === 'delim' && '>+~'.includes(davor.roh)
}

function istTyp(tokens: Token[], i: number, name: string): boolean {
	const t = tokens[i]
	return (
		t !== undefined &&
		t.art === 'ident' &&
		t.wert.toLowerCase() === name &&
		inTypposition(tokens, i)
	)
}

/** Nach `html` bei i: Index von `body`, wenn nur ein Nachfahren- oder Kind-Kombinator dazwischen steht. */
function bodyNachHtml(tokens: Token[], i: number): number {
	let j = i + 1
	while (tokens[j]?.art === 'ws' || tokens[j]?.art === 'comment') j++
	if (tokens[j]?.art === 'delim' && tokens[j].roh === '>') {
		j++
		while (tokens[j]?.art === 'ws' || tokens[j]?.art === 'comment') j++
	}
	return j > i + 1 && istTyp(tokens, j, 'body') ? j : -1
}

/** Selektor umschreiben: :root → :host, html/body → .folie (html body → .folie). */
export function transformiereSelektor(tokens: Token[]): string {
	let aus = ''
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i]
		if (t.art === '[') {
			const ende = schliessendes(tokens, i)
			aus += tokens
				.slice(i, ende + 1)
				.map((x) => x.roh)
				.join('')
			i = ende
		} else if (
			t.art === 'ident' &&
			t.wert.toLowerCase() === 'root' &&
			tokens[i - 1]?.art === ':' &&
			tokens[i - 2]?.art !== ':'
		) {
			aus += 'host'
		} else if (istTyp(tokens, i, 'html')) {
			const body = bodyNachHtml(tokens, i)
			if (body >= 0) i = body
			aus += '.folie'
		} else if (istTyp(tokens, i, 'body')) {
			aus += '.folie'
		} else {
			aus += t.roh
		}
	}
	return aus
}

/** Bedingte Gruppenregeln: ihr Block enthält wieder Regeln. */
const GRUPPENREGELN = new Set(['media', 'supports', 'container', 'layer', 'document', 'scope'])

function transformiereAtRegel(name: string, at: Token, a: Abschnitt, url: UrlUmschreiber): string {
	if (name === 'font-face') return ''
	if (name === 'import') {
		throw new Error(`@import wird nicht unterstützt: ${rohMitUrls(a.prelude, (u) => u).trim()}`)
	}
	const kopf = at.roh + rohMitUrls(a.prelude, url)
	if (a.block === null) return kopf + a.abschluss
	if (GRUPPENREGELN.has(name)) return `${kopf}{${regelListe(a.block, url)}}`
	return `${kopf}{${rohMitUrls(a.block, url)}}`
}

/** Eine Liste von Regeln (Stylesheet oder Inhalt einer Gruppenregel). */
function regelListe(tokens: Token[], url: UrlUmschreiber): string {
	let aus = ''
	let i = 0
	while (i < tokens.length) {
		const t = tokens[i]
		if (t.art === 'ws' || t.art === 'comment' || t.art === ';' || t.art === '}') {
			aus += t.roh
			i++
			continue
		}
		if (t.art === 'at') {
			const a = leseAbschnitt(tokens, i + 1)
			const regel = transformiereAtRegel(t.wert.toLowerCase(), t, a, url)
			if (regel === '') {
				// Mit der Regel fällt auch der Leerraum dahinter weg.
				while (tokens[a.weiter]?.art === 'ws') a.weiter++
			}
			aus += regel
			i = a.weiter
			continue
		}
		const a = leseAbschnitt(tokens, i)
		aus +=
			a.block === null
				? rohMitUrls(a.prelude, url) + a.abschluss
				: `${transformiereSelektor(a.prelude)}{${stilBlock(a.block, url)}}`
		i = a.weiter
	}
	return aus
}

/** Inhalt eines Stilblocks: Deklarationen, dazu verschachtelte Regeln (CSS Nesting). */
function stilBlock(tokens: Token[], url: UrlUmschreiber): string {
	let aus = ''
	let i = 0
	while (i < tokens.length) {
		const t = tokens[i]
		if (t.art === 'ws' || t.art === 'comment' || t.art === ';') {
			aus += t.roh
			i++
			continue
		}
		const a = leseAbschnitt(tokens, t.art === 'at' ? i + 1 : i)
		if (a.block === null) {
			aus += (t.art === 'at' ? t.roh : '') + rohMitUrls(a.prelude, url) + a.abschluss
		} else if (t.art === 'at') {
			aus += `${t.roh}${rohMitUrls(a.prelude, url)}{${stilBlock(a.block, url)}}`
		} else {
			aus += `${transformiereSelektor(a.prelude)}{${stilBlock(a.block, url)}}`
		}
		i = a.weiter
	}
	return aus
}

/** Ein Stylesheet der Folie für das Fragment umbauen. */
export function transformiereCss(css: string, url: UrlUmschreiber): string {
	return regelListe(tokenisiere(css), url)
}

/** Inhalt eines style-Attributs: nur die Adressen werden umgeschrieben. */
export function transformiereDeklarationen(deklarationen: string, url: UrlUmschreiber): string {
	return rohMitUrls(tokenisiere(deklarationen), url)
}

/**
 * Basis des Fragments. `.folie` ersetzt html und body: Sie ist Bezugsrahmen für absolut gesetzte Elemente
 * (wie der Anfangs-Bezugsrahmen der Seite) und eigener Stapelkontext (wie die Wurzel). Vererbte Schrift- und
 * Textangaben der umgebenden Board-Seite setzt sie auf die Ausgangswerte zurück, die auch die Folie als
 * eigenes Dokument hat. `:where()` hält die Spezifität bei null, damit `*` und die Regeln der Folie gewinnen.
 * pointer-events und visibility bleiben vererbt: Die steuert das Board am Host-Element.
 */
const VORSPANN = `:where(.folie) {
	display: block;
	position: relative;
	isolation: isolate;
	color: #000;
	font: initial;
	letter-spacing: normal;
	word-spacing: normal;
	text-align: start;
	text-indent: 0;
	text-transform: none;
	text-shadow: none;
	white-space: normal;
	word-break: normal;
	overflow-wrap: normal;
	hyphens: manual;
	list-style: initial;
	border-collapse: separate;
	border-spacing: 0;
	color-scheme: normal;
}`

/** Das ganze Stylesheet des Fragments: Basis, umgebaute Teile, zuletzt das Folienmaß. */
export function baueStylesheet(teile: string[], mass: { breite: number; hoehe: number }): string {
	const groesse = `.folie { width: ${mass.breite}px; height: ${mass.hoehe}px; }`
	return [VORSPANN, ...teile.map((t) => t.trim()), groesse].join('\n')
}
