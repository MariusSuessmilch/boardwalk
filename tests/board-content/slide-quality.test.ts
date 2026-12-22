/** What the import says about slides that are hard to read or look poor (slide-quality.ts), measured in a browser. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser } from 'playwright'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { overviewSheets, startBrowser } from '../../scripts/board-content/render'
import { measureSlide, qualityHints } from '../../scripts/board-content/slide-quality'

const folder = mkdtempSync(join(tmpdir(), 'slide-quality-'))
const solid = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: '#a35' } }).png()

let browser: Browser
beforeAll(async () => {
	browser = await startBrowser()
	await solid(400, 200).toFile(join(folder, 'photo.png'))
}, 60_000)
afterAll(async () => {
	await browser?.close()
	rmSync(folder, { recursive: true })
})

let count = 0
async function hints(body: string, width = 1600): Promise<string[]> {
	const file = join(folder, `${count++}.html`)
	writeFileSync(
		file,
		`<!doctype html><body style="margin: 0; font: 28px/1.4 sans-serif; color: #222"><main style="padding: 60px">${body}</main></body>`,
	)
	const page = await browser.newPage({ viewport: { width, height: (width / 16) * 9 } })
	await page.goto(pathToFileURL(file).href)
	const found = qualityHints('start/01-a', await measureSlide(page))
	await page.close()
	return found
}
const only = (text: RegExp) => [expect.stringMatching(text)]

describe('text that is hard to read', () => {
	it('says nothing about a clean slide', async () => {
		expect(
			await hints(
				'<h1>A starter is flour, water and time</h1><p>Feed it <b>once</b> a week, from 10–12 am.</p><img src="photo.png" width="200" alt="A jar">',
			),
		).toEqual([])
	})
	it('names small text and says how large it should be, also inside a scaled drawing', async () => {
		expect(await hints('<p style="font-size: 14px">Fine print</p>')).toEqual(
			only(/^start\/01-a: too small .*\(14 px\): "Fine print"\. Use at least 22 px/),
		)
		expect(
			await hints(
				'<svg viewBox="0 0 200 100" width="100" height="50"><text x="9" y="50" font-size="24">Label</text></svg>',
			),
		).toEqual(only(/\(12 px\): "Label"/))
	})
	it('measures small text against the width of the slide', async () => {
		expect(await hints('<p style="font-size: 20px">Fine print</p>')).toEqual([])
		expect(await hints('<p style="font-size: 20px">Fine print</p>', 1920)).toEqual(
			only(/Use at least 26 px/),
		)
	})
	it('names pale text, on its own background and with the opacity counted in', async () => {
		expect(await hints('<p style="color: #aaa">Too pale</p>')).toEqual(
			only(/too close to its background \(#aaaaaa on #ffffff\): "Too pale"/),
		)
		expect(await hints('<p style="opacity: 0.35">Too pale</p>')).toHaveLength(1)
		expect(
			await hints('<p style="background: #1d56c9; color: #fff; padding: 9px">White on blue</p>'),
		).toEqual([])
	})
	it('takes the middle of a gradient as the background', async () => {
		const on = (gradient: string) =>
			`<div style="background: linear-gradient(90deg, ${gradient}); padding: 40px; color: #a9a9c0">On a gradient</div>`
		expect(await hints(on('#eef, #fde'))).toEqual(only(/"On a gradient"/))
		expect(await hints(on('#112, #223'))).toEqual([])
	})
	it('reads the colour behind a label from the shape under it and leaves text on a photo alone', async () => {
		const label = (fill: string) =>
			`<svg width="300" height="90"><rect width="300" height="90" fill="${fill}"/><text x="60" y="55" fill="#fff">Label</text></svg>`
		expect(await hints(label('#1d56c9'))).toEqual([])
		expect(await hints(label('#ffd84d'))).toEqual(only(/#ffffff on #ffd84d/))
		expect(
			await hints(
				'<div style="position: relative"><img src="photo.png" width="300" alt=""><b style="position: absolute; left: 40px; top: 40px; color: #fff">On it</b></div>',
			),
		).toEqual([])
	})
	it('names text on other text, but not lines that stand close together', async () => {
		expect(
			await hints('<p>First text</p><p style="margin: -60px 0 0 20px">Second text</p>'),
		).toEqual(only(/the text "First text" lies on the text "Second text"/))
		expect(
			await hints('<h1 style="line-height: 0.95; margin: 0">One<br>two</h1><p>three</p>'),
		).toEqual([])
	})
	it('names headings of cards side by side that are not in line', async () => {
		const row = (style: string) => {
			const card = (lines: number) =>
				`<div style="flex: 1; display: flex; flex-direction: column; border: 2px solid #ccc; padding: 40px; ${style}"><h2>Card ${lines}</h2><p>${'Line<br>'.repeat(lines)}</p></div>`
			return `<div style="display: flex; gap: 40px; height: 600px">${card(2)}${card(6)}</div>`
		}
		expect(await hints(row('justify-content: center'))).toEqual(
			only(/the headings of the cards are not in line: "Card 2", "Card 6"/),
		)
		expect(await hints(row(''))).toEqual([])
	})
	it('names text at the edge of the slide', async () => {
		expect(await hints('<p style="position: absolute; left: 8px; top: 300px">Edge</p>')).toEqual(
			only(/too close to the edge of the slide: "Edge"/),
		)
		// The title bar of the theme: 28 px of padding, the line box reaches into it
		expect(
			await hints(
				'<h1 style="position: absolute; left: 80px; top: 28px; margin: 0; font-size: 64px; line-height: 1.1">Title</h1>',
			),
		).toEqual([])
	})
})

describe('wording', () => {
	it('names a slide with too many words and does not count text to copy', async () => {
		const text = 'word '.repeat(140)
		expect(await hints(`<p>${text}</p>`)).toEqual(only(/140 words are too many/))
		expect(await hints(`<pre data-miro="code" style="white-space: normal">${text}</pre>`)).toEqual(
			[],
		)
	})
	it('names long dashes, placeholders and empty phrases, also across a bold word', async () => {
		expect(await hints('<p>Bread — our passion</p>')).toEqual(
			only(/a long dash in "Bread — our passion"/),
		)
		expect(await hints('<p>Brot – unsere Liebe</p>')).toHaveLength(1)
		expect(await hints('<p>Ask [your name]</p>')).toEqual(only(/a placeholder is still there/))
		expect(await hints('<p>Unlock the <b>full potential</b> of dough</p>')).toEqual(
			only(/an empty phrase: "Unlock the full potential"/),
		)
		expect(await hints('<p>Das hebt dein Brot auf das nächste Level.</p>')).toHaveLength(1)
		expect(await hints('<p>In der heutigen schnelllebigen Arbeitswelt</p>')).toHaveLength(1)
	})
})

describe('pictures', () => {
	it('names a blurry one, a stretched one and one without a description', async () => {
		expect(await hints('<img src="photo.png" width="800" alt="A jar">')).toEqual(
			only(/the picture photo\.png looks blurry: it has 0\.5 pixels/),
		)
		expect(
			await hints('<img src="photo.png" style="width: 100px; height: 100px" alt="A jar">'),
		).toEqual(only(/photo\.png is stretched by 100 %/))
		expect(await hints('<img src="photo.png" width="200">')).toEqual(only(/has no description/))
	})
	it('knows object-fit and pictures in the background', async () => {
		const size = 'width: 150px; height: 150px'
		expect(await hints(`<img src="photo.png" style="${size}; object-fit: cover" alt="">`)).toEqual(
			[],
		)
		expect(
			await hints(
				'<div style="width: 900px; height: 300px; background: url(photo.png) center / cover"></div>',
			),
		).toEqual(only(/looks blurry/))
	})
})

it('puts twelve slides on an overview sheet', async () => {
	const slides = await Promise.all(Array.from({ length: 13 }, () => solid(1600, 900).toBuffer()))
	const sheets = await overviewSheets(slides)
	const sizes = await Promise.all(sheets.map((sheet) => sharp(sheet).metadata()))
	expect(sizes.map(({ width, height }) => [width, height])).toEqual([
		[1984, 1520],
		[1984, 392],
	])
})
