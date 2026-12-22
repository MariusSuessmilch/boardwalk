/**
 * Finds what does not fit on the slide: text below or beside its edge, text cut off by a box that hides what does not
 * fit, text that runs over the edge of its card, and a video, quiz or exercise that reaches the edge of the slide. It
 * also finds tall cards that are empty in their lower part. Runs in the browser on the rendered slide; the import turns
 * the result into hints.
 */
import type { Page } from 'playwright'

export interface CutText {
	/** the text; for `area` the kind of area, for `empty` nothing */
	text: string
	/** what cuts it off or what it runs over; `area`: an area at the edge of the slide; `empty`: half-empty cards */
	by: 'slide' | 'box' | 'card' | 'area' | 'empty'
	/** missing pixels; for `empty` the pixels below the longest content */
	px: number
}

/** Rounding and the overhang of italic or tall letters do not count. */
const TOLERANCE_PX = 6

/** Self-contained: it is sent to the page as source text. */
function findCutText(tolerance: number): CutText[] {
	const found: CutText[] = []
	const seen = new Set<Element>()
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
	const width = document.documentElement.clientWidth
	const height = document.documentElement.clientHeight
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement
		const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
		if (!text || !parent || seen.has(parent)) continue
		if (
			parent.closest('style, script, svg, [data-quiz], [data-interaktiv], [aria-hidden="true"]')
		) {
			continue
		}
		if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
		const range = document.createRange()
		range.selectNodeContents(node)
		const box = range.getBoundingClientRect()
		if (box.width < 2 || box.height < 2) continue
		const beyond = (edge: { left: number; top: number; right: number; bottom: number }) =>
			Math.max(
				edge.left - box.left,
				edge.top - box.top,
				box.right - edge.right,
				box.bottom - edge.bottom,
			)
		let by: CutText['by'] = 'slide'
		let px = beyond({ left: 0, top: 0, right: width, bottom: height })
		for (
			let e: Element | null = parent;
			e && e !== document.body && px <= tolerance;
			e = e.parentElement
		) {
			if (getComputedStyle(e).overflow !== 'visible') {
				by = 'box'
				px = beyond(e.getBoundingClientRect())
			}
		}
		// The nearest visible card: its text belongs inside the padding. A badge placed by hand may overlap.
		const room = Math.max(tolerance, parseFloat(getComputedStyle(parent).fontSize) / 4)
		for (let e: Element | null = parent; e && e !== document.body && px <= tolerance;) {
			const style = getComputedStyle(e)
			if (style.position === 'absolute' || style.position === 'fixed') break
			const visible =
				parseFloat(style.borderBottomWidth) > 0 ||
				style.backgroundImage !== 'none' ||
				!/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor)
			if (visible && !style.display.startsWith('inline')) {
				const card = e.getBoundingClientRect()
				const over = beyond({
					left: card.left + parseFloat(style.paddingLeft),
					top: card.top + parseFloat(style.paddingTop),
					right: card.right - parseFloat(style.paddingRight),
					bottom: card.bottom - parseFloat(style.paddingBottom),
				})
				if (over > room) {
					by = 'card'
					px = over
				}
				break
			}
			e = e.parentElement
		}
		if (px <= tolerance) continue
		seen.add(parent)
		found.push({ text: text.slice(0, 60), by, px: Math.round(px) })
	}
	for (const [kind, selector] of [
		['video', '[data-video]'],
		['quiz', '[data-quiz]'],
		['exercise', '[data-interaktiv]'],
	] as const) {
		for (const area of document.querySelectorAll(selector)) {
			const box = area.getBoundingClientRect()
			// An area that fills the slide from top to bottom is meant that way
			if (box.top > tolerance && box.bottom > height - tolerance)
				found.push({ text: kind, by: 'area', px: Math.round(box.bottom - height) })
		}
	}
	// Cards as tall as the slide with a few lines at the top. One full card is enough: its neighbours follow its height.
	const below: number[] = []
	for (const card of document.querySelectorAll<HTMLElement>('body *')) {
		const box = card.getBoundingClientRect()
		if (box.height < height * 0.45 || box.width < width * 0.2 || box.width > width * 0.9) continue
		const style = getComputedStyle(card)
		const outlined = parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle === 'solid'
		// A dashed frame is room for sticky notes
		if (
			style.borderBottomStyle === 'dashed' ||
			card.closest('svg, [data-video], [data-quiz], [data-interaktiv]')
		)
			continue
		if (!outlined || !card.textContent?.trim()) continue
		const range = document.createRange()
		range.selectNodeContents(card)
		const rects = [...range.getClientRects()]
		const under = box.bottom - Math.max(...rects.map((rect) => rect.bottom))
		const above = Math.min(...rects.map((rect) => rect.top)) - box.top
		// Centered content has as much room above as below
		below.push(under > above * 1.5 ? under : 0)
	}
	const least = Math.min(...below)
	if (below.length > 0 && least > height * 0.2)
		found.push({ text: '', by: 'empty', px: Math.round(least) })
	return found
}

export async function cutTexts(page: Page): Promise<CutText[]> {
	// tsx marks inner functions with a helper that the page does not have
	return (await page.evaluate(
		`(() => { const __name = (f) => f; return (${findCutText.toString()})(${TOLERANCE_PX}) })()`,
	)) as CutText[]
}

export function cutTextHints(slide: string, found: readonly CutText[]): string[] {
	const empty = found.some(({ by }) => by === 'empty')
	const tooLong = found.filter(({ by }) => by !== 'empty')
	const more = tooLong.length > 3 ? [`${slide}: ${tooLong.length - 3} more texts do not fit`] : []
	return [
		...tooLong
			.slice(0, 3)
			.map(({ text, by, px }) =>
				by === 'area'
					? `${slide}: the ${text} reaches the lower edge of the slide. Make it smaller, so that the slide keeps its margin`
					: by === 'card'
						? `${slide}: the content of the card with "${text}" is too large for it (${px} px). Shorten it or make the card larger`
						: `${slide}: the text "${text}" is cut off by ${by === 'slide' ? 'the edge of the slide' : 'the box around it'} (${px} px too long). Shorten it or make room`,
			),
		...more,
		...(empty
			? [
					`${slide}: the lower part of every card is empty. Make the text larger, add a drawing, or make the cards only as tall as their text`,
				]
			: []),
	]
}
