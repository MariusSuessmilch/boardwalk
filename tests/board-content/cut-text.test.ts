/** What the import says about content that does not fit on the slide (cut-text.ts), measured in a browser. */
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cutTextHints, cutTexts } from '../../scripts/board-content/cut-text'
import { startBrowser } from '../../scripts/board-content/render'

let browser: Browser
beforeAll(async () => {
	browser = await startBrowser()
}, 60_000)
afterAll(() => browser?.close())

const CARD =
	'margin: 60px; width: 400px; height: 60px; padding: 24px; border: 2px solid #333; font: 28px/1.3 sans-serif'
const LONG = 'Warm water makes the dough rise faster, cold water makes it rise more slowly.'

async function hints(body: string): Promise<string[]> {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
	await page.setContent(`<!doctype html><body style="margin: 0">${body}</body>`)
	const found = cutTextHints('start/01-a', await cutTexts(page))
	await page.close()
	return found
}

describe('content that does not fit', () => {
	it('says nothing about a slide on which everything fits', async () => {
		expect(
			await hints(
				`<div style="${CARD}">Warm water</div><div style="font-size: 96px; line-height: 1; background: #eee">50 g</div><div data-video="1" style="position: absolute; top: 300px; width: 900px; height: 500px"></div>`,
			),
		).toEqual([])
	})
	it('names a text that runs over the edge of its card or into its padding', async () => {
		expect(await hints(`<div style="${CARD}"><p style="margin: 0">${LONG}</p></div>`)).toEqual([
			expect.stringMatching(
				/^start\/01-a: the content of the card with "Warm water makes .* is too large for it/,
			),
		])
	})
	it('leaves a badge alone that was placed on the edge of a card on purpose', async () => {
		expect(
			await hints(
				`<div style="${CARD}; position: relative">Dough<b style="position: absolute; top: -20px; left: -20px">1</b></div>`,
			),
		).toEqual([])
	})
	it('names text below the slide and text that a box cuts off', async () => {
		const found = await hints(
			`<p style="position: absolute; top: 890px">Too low</p><div style="height: 30px; overflow: hidden; width: 200px; font-size: 28px">${LONG}</div>`,
		)
		expect(found.join('\n')).toMatch(/"Too low" is cut off by the edge of the slide/)
		expect(found.join('\n')).toMatch(/"Warm water .* is cut off by the box around it/)
	})
	it('names a video that reaches the lower edge, but not one that fills the slide', async () => {
		const video = (top: number) =>
			`<div data-video="1" style="position: absolute; top: ${top}px; bottom: 0; width: 900px"></div>`
		expect(await hints(video(200))).toEqual([
			'start/01-a: the video reaches the lower edge of the slide. Make it smaller, so that the slide keeps its margin',
		])
		expect(await hints(video(0))).toEqual([])
	})
	it('names cards that are empty in their lower part, unless one of them is full or they hold sticky notes', async () => {
		const card = (lines: number, more = '') =>
			`<div style="box-sizing: border-box; width: 45%; height: 600px; padding: 24px; border: 2px solid #333; font: 28px/40px sans-serif; ${more}">${'Water<br>'.repeat(lines)}</div>`
		const row = (...cards: string[]) =>
			`<div style="display: flex; gap: 20px">${cards.join('')}</div>`
		expect(await hints(row(card(4), card(6)))).toEqual([
			'start/01-a: the lower part of every card is empty. Make the text larger, add a drawing, or make the cards only as tall as their text',
		])
		expect(await hints(row(card(4), card(12)))).toEqual([])
		expect(await hints(row(card(1, 'border-style: dashed')))).toEqual([])
		expect(
			await hints(row(card(6, 'display: flex; flex-direction: column; justify-content: center'))),
		).toEqual([])
	})
})
