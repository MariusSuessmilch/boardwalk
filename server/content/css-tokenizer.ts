/**
 * CSS-Tokenizer (aus scripts/board-content/css.ts hierher verschoben, dort wieder exportiert).
 *
 * Eigener Tokenizer nach CSS Syntax Level 3 (vereinfacht), verlustfrei: Jedes Token trägt seinen Quelltext,
 * zusammengesetzt ergibt sich das Stylesheet unverändert. Er liegt unter server/content/, weil die Prüfung
 * (css-check.ts) im Sync-Image läuft, das nur server/ enthält.
 */

export type TokenArt =
	| 'ws'
	| 'comment'
	| 'string'
	| 'url'
	| 'function'
	| 'ident'
	| 'at'
	| 'hash'
	| 'zahl'
	| 'delim'
	| '('
	| ')'
	| '['
	| ']'
	| '{'
	| '}'
	| ':'
	| ';'
	| ','

export interface Token {
	art: TokenArt
	/** Quelltext des Tokens. */
	roh: string
	/** Name (ident, function, at, hash), Inhalt (string) oder Adresse (url). */
	wert: string
}

const EINZELN = new Set(['(', ')', '[', ']', '{', '}', ':', ';', ','])

function istLeerraum(c: string | undefined): boolean {
	return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f'
}

function istNamensstart(c: string | undefined): boolean {
	return c !== undefined && (/[a-zA-Z_]/.test(c) || c.charCodeAt(0) >= 0x80)
}

function istNamenszeichen(c: string | undefined): boolean {
	return c !== undefined && (istNamensstart(c) || /[0-9-]/.test(c))
}

function istEscape(css: string, i: number): boolean {
	return css[i] === '\\' && css[i + 1] !== undefined && css[i + 1] !== '\n'
}

function beginntIdent(css: string, i: number): boolean {
	if (css[i] === '-') {
		return istNamensstart(css[i + 1]) || css[i + 1] === '-' || istEscape(css, i + 1)
	}
	return istNamensstart(css[i]) || istEscape(css, i)
}

function beginntZahl(css: string, i: number): boolean {
	const c = css[i]
	const ziffer = (x: string | undefined) => x !== undefined && x >= '0' && x <= '9'
	if (c === '+' || c === '-') {
		return ziffer(css[i + 1]) || (css[i + 1] === '.' && ziffer(css[i + 2]))
	}
	if (c === '.') return ziffer(css[i + 1])
	return ziffer(c)
}

/** Liest einen Namen ab i und liefert das Ende. */
function leseName(css: string, i: number): number {
	while (i < css.length) {
		if (istEscape(css, i)) i += 2
		else if (istNamenszeichen(css[i])) i++
		else break
	}
	return i
}

const ZAHL = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/y

/** Liest eine Zahl ab i, mit Prozentzeichen oder Einheit. */
function leseZahl(css: string, i: number): number {
	ZAHL.lastIndex = i
	ZAHL.test(css)
	const ende = ZAHL.lastIndex
	if (css[ende] === '%') return ende + 1
	return beginntIdent(css, ende) ? leseName(css, ende) : ende
}

/** Liest eine Zeichenkette ab dem Anführungszeichen bei i. Liefert Ende und Inhalt. */
function leseString(css: string, i: number): [number, string] {
	const quote = css[i]
	let j = i + 1
	let inhalt = ''
	while (j < css.length && css[j] !== quote && css[j] !== '\n') {
		if (css[j] === '\\' && j + 1 < css.length) {
			inhalt += css[j + 1]
			j += 2
		} else {
			inhalt += css[j++]
		}
	}
	return [css[j] === quote ? j + 1 : j, inhalt]
}

/** Liest den Rest eines url(-Tokens ohne Anführungszeichen ab i (nach der Klammer). */
function leseUrlRest(css: string, i: number): [number, string] {
	let adresse = ''
	while (i < css.length && css[i] !== ')') {
		if (css[i] === '\\' && i + 1 < css.length) {
			adresse += css[i + 1]
			i += 2
		} else {
			adresse += css[i++]
		}
	}
	return [i < css.length ? i + 1 : i, adresse.trim()]
}

/** Ident, Funktion oder url(…) ohne Anführungszeichen ab i: Art, Ende und Wert. */
function leseIdentArtig(css: string, i: number): [TokenArt, number, string] {
	const ende = leseName(css, i)
	const name = css.slice(i, ende)
	if (css[ende] !== '(') return ['ident', ende, name]
	let j = ende + 1
	while (istLeerraum(css[j])) j++
	if (name.toLowerCase() !== 'url' || css[j] === '"' || css[j] === "'") {
		return ['function', ende + 1, name]
	}
	const [urlEnde, adresse] = leseUrlRest(css, ende + 1)
	return ['url', urlEnde, adresse]
}

/** Zerlegt CSS in Token. Die Rohtexte ergeben zusammen wieder genau die Eingabe. */
export function tokenisiere(css: string): Token[] {
	const tokens: Token[] = []
	let i = 0
	while (i < css.length) {
		const start = i
		const c = css[i]
		let art: TokenArt
		let wert = ''
		if (css.startsWith('/*', i)) {
			const ende = css.indexOf('*/', i + 2)
			i = ende === -1 ? css.length : ende + 2
			art = 'comment'
		} else if (istLeerraum(c)) {
			while (istLeerraum(css[i])) i++
			art = 'ws'
		} else if (`"'`.includes(c)) {
			;[i, wert] = leseString(css, i)
			art = 'string'
		} else if (c === '#' && (istNamenszeichen(css[i + 1]) || istEscape(css, i + 1))) {
			i = leseName(css, i + 1)
			art = 'hash'
			wert = css.slice(start + 1, i)
		} else if (beginntZahl(css, i)) {
			i = leseZahl(css, i)
			art = 'zahl'
		} else if (beginntIdent(css, i)) {
			;[art, i, wert] = leseIdentArtig(css, i)
		} else if (c === '@' && beginntIdent(css, i + 1)) {
			i = leseName(css, i + 1)
			art = 'at'
			wert = css.slice(start + 1, i)
		} else {
			i++
			art = EINZELN.has(c) ? (c as TokenArt) : 'delim'
		}
		tokens.push({ art, roh: css.slice(start, i), wert })
	}
	return tokens
}
