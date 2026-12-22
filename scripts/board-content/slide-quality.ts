/**
 * Finds what makes a slide look or read poorly although everything fits: text that is too small, too pale, too close to
 * the edge or on top of other text, cards whose headings are not in line, too many words, pictures that are blurry,
 * stretched or have no description, long dashes, placeholders and empty phrases. Measured in the browser on the rendered slide; the import turns the result into hints. The rules behind
 * it are in docs/agents/good-slides.md.
 */
import type { Page } from 'playwright'
import { kontrast } from '../../src/board/react/quiz/farben'

export interface SlideText {
	text: string
	/** texts of the same paragraph have the same number */
	block: number
	/** size as shown, in pixels of the slide */
	size: number
	bold: boolean
	/** letters and what is behind them as `#rrggbb` (a gradient: its middle); null when a picture is behind them */
	color: string | null
	background: string | null
	/** pixels to the nearest edge of the slide; negative beyond it (cut-text.ts names that) */
	margin: number
	/** reading text; false for labels in a drawing and for text to copy */
	reading: boolean
}

export interface SlidePicture {
	file: string
	/** pixels of the file per pixel of the slide */
	density: number
	/** 1 = as in the file, 1.2 = one side is 20 % too long */
	stretch: number
	described: boolean
}

export interface SlideMeasure {
	width: number
	texts: SlideText[]
	/** pairs of texts that lie on each other */
	overlaps: [string, string][]
	/** headings of cards side by side that do not start at the same height */
	uneven: string[]
	pictures: SlidePicture[]
}

/** Self-contained: it is sent to the page as source text. Runs last on a page, it changes the pointer events. */
async function measure(): Promise<SlideMeasure> {
	const rule = document.createElement('style')
	rule.textContent = '* { pointer-events: auto !important }'
	document.head.append(rule)

	const canvas = document.createElement('canvas')
	canvas.width = canvas.height = 1
	const context = canvas.getContext('2d', { willReadFrequently: true })!
	const rgba = (color: string) => {
		context.clearRect(0, 0, 1, 1)
		context.fillStyle = color
		context.fillRect(0, 0, 1, 1)
		const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
		return [r!, g!, b!, a! / 255] as const
	}
	const hex = (c: readonly number[]) =>
		'#' +
		c
			.slice(0, 3)
			.map((v) => Math.round(v).toString(16).padStart(2, '0'))
			.join('')
	/** Colour behind a point, from the element `from` downwards; null for a picture. */
	const behind = (x: number, y: number, from: Element): number[] | null => {
		const stack = document.elementsFromPoint(x, y)
		const start = stack.indexOf(from)
		const layers: (readonly [number, number, number, number])[] = []
		for (const e of start < 0 ? stack : stack.slice(start)) {
			const style = getComputedStyle(e)
			const shape = e instanceof SVGGeometryElement
			if (/^(img|image|video|canvas|iframe)$/.test(e.localName)) return null
			if (shape && style.fill.startsWith('url')) return null
			if (style.backgroundImage !== 'none') {
				const stops = style.backgroundImage.match(/(?:rgba?|color|oklch|oklab)\([^()]*\)/g)
				if (!stops || style.backgroundImage.includes('url(')) return null
				const colors = stops.map(rgba)
				const middle = (i: number) => colors.reduce((sum, c) => sum + c[i]!, 0) / colors.length
				layers.push([middle(0), middle(1), middle(2), middle(3)])
				if (middle(3) > 0.99) break
			}
			if (e instanceof SVGElement && !shape && e.localName !== 'svg') continue
			if (shape && style.fill === 'none') continue
			const c = rgba(shape ? style.fill : style.backgroundColor)
			const alpha = c[3] * parseFloat(style.opacity)
			if (alpha > 0) layers.push([c[0], c[1], c[2], alpha])
			if (alpha > 0.99) break
		}
		let color = [255, 255, 255]
		for (const [r, g, b, a] of layers.reverse())
			color = [r, g, b].map((v, i) => v * a + color[i]! * (1 - a))
		return color
	}
	const scaleOf = (e: Element) => {
		if (e instanceof SVGGraphicsElement) {
			const m = e.getScreenCTM()
			return m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1
		}
		let scale = 1
		for (let p: Element | null = e; p; p = p.parentElement) {
			const transform = getComputedStyle(p).transform
			if (transform === 'none') continue
			const m = new DOMMatrix(transform)
			scale *= Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))
		}
		return scale
	}

	const SKIP =
		'style, script, [data-quiz], [data-interaktiv], [data-video], [aria-hidden="true"], .bw-slide__meta'
	const width = document.documentElement.clientWidth
	const height = document.documentElement.clientHeight
	const texts: SlideText[] = []
	const blocks: Element[] = []
	const lines: { text: string; block: number; box: DOMRect }[] = []
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement
		const text = (node.textContent ?? '').replace(/\s+/g, ' ')
		if (!text.trim() || !parent || parent.closest(SKIP)) continue
		if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
		const range = document.createRange()
		range.selectNodeContents(node)
		const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
		if (rects.length === 0) continue
		let block: Element = parent
		while (
			block.parentElement &&
			(getComputedStyle(block).display === 'inline' || block.localName === 'tspan')
		)
			block = block.parentElement
		if (!blocks.includes(block)) blocks.push(block)
		const number = blocks.indexOf(block)
		const style = getComputedStyle(parent)
		const svg = parent instanceof SVGElement
		const first = rects[0]!
		const back = behind(first.x + first.width / 2, first.y + first.height / 2, parent)
		let color: string | null = null
		if (back && !(svg && style.fill.startsWith('url'))) {
			const c = rgba(svg ? style.fill : style.color)
			let alpha = c[3]
			for (let e: Element | null = parent; e; e = e.parentElement)
				alpha *= parseFloat(getComputedStyle(e).opacity)
			color = hex(back.map((v, i) => c[i]! * alpha + v * (1 - alpha)))
		}
		texts.push({
			text,
			block: number,
			size: parseFloat(style.fontSize) * scaleOf(parent),
			bold: parseInt(style.fontWeight, 10) >= 600,
			color,
			background: back && hex(back),
			// Letters are not as tall as their line: a fifth of it is empty above and below them
			margin: Math.min(
				...rects.map((r) =>
					Math.min(r.left, r.top + r.height / 5, width - r.right, height - r.bottom + r.height / 5),
				),
			),
			reading: !svg && !parent.closest('[data-miro="code"], [data-kopiertext], pre, code'),
		})
		// The middle half of a line: lines that stand close together do not count as overlapping
		for (const r of rects)
			lines.push({
				text: text.trim(),
				block: number,
				box: new DOMRect(r.x, r.y + r.height / 4, r.width, r.height / 2),
			})
	}

	const overlaps: [string, string][] = []
	const seen = new Set<string>()
	lines.forEach((a, i) => {
		for (const b of lines.slice(i + 1)) {
			if (a.block === b.block || seen.has(`${a.block}/${b.block}`)) continue
			const w = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left)
			const h = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top)
			if (w < 4 || h < 4) continue
			seen.add(`${a.block}/${b.block}`)
			overlaps.push([a.text, b.text])
		}
	})

	const pictures: SlidePicture[] = []
	const RASTER = /\.(png|jpe?g|webp|gif|avif)$/i
	const add = (
		address: string,
		natural: { w: number; h: number },
		box: { w: number; h: number },
		fit: string,
		described: boolean,
	) => {
		const path = decodeURIComponent(address.split(/[?#]/)[0]!)
		const raster = RASTER.test(path) || /^data:image\/(?!svg)/.test(address)
		if (!natural.w || !natural.h || box.w < 2 || box.h < 2) return
		const x = box.w / natural.w
		const y = box.h / natural.h
		const scale =
			fit === 'contain'
				? Math.min(x, y)
				: fit === 'scale-down'
					? Math.min(1, x, y)
					: fit === 'none'
						? 1
						: Math.max(x, y)
		pictures.push({
			file: address.startsWith('data:') ? 'picture' : path.split('/').at(-1)!,
			density: raster ? 1 / scale : Infinity,
			stretch: fit === 'fill' ? Math.max(x / y, y / x) : 1,
			described,
		})
	}
	for (const e of document.querySelectorAll<HTMLElement>('body, body *')) {
		if (e.closest(SKIP) || !e.checkVisibility()) continue
		const style = getComputedStyle(e)
		if (e instanceof HTMLImageElement) {
			const inner = {
				w: e.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
				h: e.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
			}
			const scale = scaleOf(e)
			add(
				e.currentSrc || e.src,
				{ w: e.naturalWidth, h: e.naturalHeight },
				{ w: inner.w * scale, h: inner.h * scale },
				style.objectFit,
				e.hasAttribute('alt') || e.hasAttribute('aria-label') || e.hasAttribute('aria-labelledby'),
			)
			continue
		}
		const url = /^url\("([^"]+)"\)$/.exec(style.backgroundImage)?.[1]
		if (!url || !/^(cover|contain)$/.test(style.backgroundSize)) continue
		const image = new Image()
		image.src = url
		if (
			!(await image.decode().then(
				() => true,
				() => false,
			))
		)
			continue
		const box = e.getBoundingClientRect()
		add(
			url,
			{ w: image.naturalWidth, h: image.naturalHeight },
			{ w: box.width, h: box.height },
			style.backgroundSize,
			true,
		)
	}
	const uneven: string[] = []
	const rows = new Map<string, { text: string; top: number }[]>()
	const parents = new Map<Element, number>()
	for (const heading of document.querySelectorAll('h2, h3, h4')) {
		const card = heading.parentElement!
		if (card.firstElementChild !== heading || card.closest(SKIP)) continue
		const style = getComputedStyle(card)
		if (!(parseFloat(style.borderBottomWidth) > 0)) continue
		const parent = card.parentElement!
		if (!parents.has(parent)) parents.set(parent, parents.size)
		const box = card.getBoundingClientRect()
		const row = `${parents.get(parent)} ${Math.round(box.top / 4)} ${Math.round(box.height / 4)}`
		const heads = rows.get(row) ?? []
		heads.push({ text: heading.textContent!.trim(), top: heading.getBoundingClientRect().top })
		rows.set(row, heads)
	}
	for (const heads of rows.values()) {
		const tops = heads.map((h) => h.top)
		if (Math.max(...tops) - Math.min(...tops) > 12) uneven.push(...heads.map((h) => h.text))
	}
	return { width, texts, overlaps, uneven, pictures }
}

export async function measureSlide(page: Page): Promise<SlideMeasure> {
	// tsx marks inner functions with a helper that the page does not have
	return (await page.evaluate(
		`(async () => { const __name = (f) => f; return (${measure.toString()})() })()`,
	)) as SlideMeasure
}

/** Smaller text cannot be read from the back of a room, on a slide 1600 px wide. */
const SMALLEST = 18
/** WCAG AA; large is 24 px, or 19 px in bold. */
const CONTRAST = 4.5
const CONTRAST_LARGE = 3
const MOST_WORDS = 130
/** Below this a picture looks soft on a laptop with a sharp screen. */
const DENSITY = 1.25
const MARGIN = 24
const STRETCH = 1.04

const PLACEHOLDER =
	/lorem ipsum|\bTODO\b|\bTBD\b|\bX{3,}\b|\[(?:your|insert|add|enter|dein|euer|hier|bitte)\b[^\]]*\]/i
/** Phrases that say nothing and that readers know from generated texts. Short on purpose: judging wording needs a reader. */
const EMPTY_PHRASE = new RegExp(
	[
		"in today['’]s [\\w-]+(?: [\\w-]+)? (?:world|age|landscape)",
		'unlock (?:the|your) (?:full )?(?:power|potential)',
		'to the next level',
		'game[- ]changer',
		'seamless(?:ly)?',
		'delve into',
		"let['’]s dive in(?:to)?",
		'harness the power',
		'embark on',
		'in (?:der|einer) heutigen (?:[\\wäöüß]+ ){0,2}[\\wäöüß]*welt',
		'schlüssel zum erfolg',
		'key to success',
		'auf (?:das|ein) (?:nächste|neue)s? (?:Level|Niveau)',
		'(?:volle[sn]?|ganze[sn]?) Potenzial',
		'nahtlos',
		'tauche(?:n Sie|t)? ein in',
	].join('|'),
	'i',
)

const quote = (text: string) => {
	const t = text.trim()
	return `"${t.length > 50 ? `${t.slice(0, 50).trimEnd()} …` : t}"`
}
/** The first two examples and how many more there are. */
const examples = (texts: readonly string[]) => {
	const all = [...new Set(texts.map(quote))]
	return all.slice(0, 2).join(', ') + (all.length > 2 ? ` and ${all.length - 2} more` : '')
}

export function qualityHints(slide: string, m: SlideMeasure): string[] {
	const hints: string[] = []
	const scale = m.width / 1600
	const small = m.texts.filter((t) => t.size < SMALLEST * scale - 0.5)
	if (small.length > 0) {
		const size = Math.round(Math.min(...small.map((t) => t.size)))
		hints.push(
			`too small to read from a distance (${size} px): ${examples(small.map((t) => t.text))}. Use at least ${Math.round(22 * scale)} px, better ${Math.round(26 * scale)} px, and shorten the text if it no longer fits`,
		)
	}
	const pale = m.texts.filter((t) => {
		if (!t.color || !t.background) return false
		const large = t.size >= 24 * scale || (t.bold && t.size >= 19 * scale)
		return kontrast(t.color, t.background) < (large ? CONTRAST_LARGE : CONTRAST)
	})
	if (pale.length > 0) {
		const { color, background } = pale[0]!
		hints.push(
			`hard to read, the text is too close to its background (${color} on ${background}): ${examples(pale.map((t) => t.text))}. Use a darker or a lighter colour`,
		)
	}
	const edge = m.texts.filter((t) => t.margin >= 0 && t.margin < MARGIN * scale - 0.5)
	if (edge.length > 0)
		hints.push(
			`too close to the edge of the slide: ${examples(edge.map((t) => t.text))} (${Math.round(Math.min(...edge.map((t) => t.margin)))} px). Leave at least ${Math.round(MARGIN * scale)} px, better the margin of the other slides`,
		)
	if (m.overlaps.length > 0) {
		const [a, b] = m.overlaps[0]!
		hints.push(`the text ${quote(a)} lies on the text ${quote(b)}. Move one of them`)
	}

	if (m.uneven.length > 0)
		hints.push(
			`the headings of the cards are not in line: ${examples(m.uneven)}. Start the text of every card at the top, and make the row only as tall as its text if much stays empty`,
		)

	const paragraphs = new Map<number, string>()
	for (const t of m.texts) paragraphs.set(t.block, (paragraphs.get(t.block) ?? '') + t.text)
	const reading = m.texts
		.filter((t) => t.reading)
		.map((t) => t.text)
		.join(' ')
	const words = reading.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length
	if (words > MOST_WORDS)
		hints.push(
			`${words} words are too many for one slide. Keep what the group has to see, move the rest into the trainer notes or onto a second slide`,
		)
	const found = (rule: RegExp) => [...paragraphs.values()].filter((text) => rule.test(text))
	const dashes = found(/—|\s–\s/)
	if (dashes.length > 0)
		hints.push(`a long dash in ${examples(dashes)}. Write two sentences, or use a comma or a colon`)
	const placeholders = found(PLACEHOLDER)
	if (placeholders.length > 0)
		hints.push(`a placeholder is still there: ${examples(placeholders)}. Write the real text`)
	const empty = found(EMPTY_PHRASE).map((text) => EMPTY_PHRASE.exec(text)![0])
	if (empty.length > 0)
		hints.push(`an empty phrase: ${examples(empty)}. Say what is meant, or leave the sentence out`)

	for (const p of m.pictures) {
		if (p.density < DENSITY)
			hints.push(
				`the picture ${p.file} looks blurry: it has ${p.density.toFixed(1)} pixels for each pixel on the slide. Use a larger file with at least 2, or show it smaller`,
			)
		if (p.stretch > STRETCH)
			hints.push(
				`the picture ${p.file} is stretched by ${Math.round((p.stretch - 1) * 100)} %. Give it object-fit: cover, or only one of width and height`,
			)
		if (!p.described)
			hints.push(
				`the picture ${p.file} has no description. Say in alt what it shows, or write alt="" when it is only decoration`,
			)
	}
	return hints.map((hint) => `${slide}: ${hint}`)
}
