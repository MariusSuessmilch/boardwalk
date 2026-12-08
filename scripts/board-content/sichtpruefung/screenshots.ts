/**
 * Screenshots der Sichtprüfung (main.tsx) nach reports/board-content/. Vite-Dev-Server muss laufen:
 *
 *   npx vite --port 5403 --strictPort
 *   ./node_modules/.bin/tsx scripts/board-content/sichtpruefung/screenshots.ts [http://localhost:5403]
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const BASIS = process.argv[2] ?? 'http://localhost:5403'
const SEITE = '/scripts/board-content/sichtpruefung/index.html'
const ZIEL = resolve(import.meta.dirname, '../../../reports/board-content')

const AUFNAHMEN: { name: string; query: string; breite?: number; hoehe?: number }[] = [
	{
		name: 'tag02-weiche-verbinder',
		query:
			'frames=tag02-14-weiche,tag02-15-uebung-email,tag02-16-ergebnis-a,tag02-17-uebung-html,tag02-18-ergebnis-b,tag02-19-api-demo',
		breite: 1800,
		hoehe: 1000,
	},
	{ name: 'tag10-08-qr', query: 'frames=tag10-08-aufgaben' },
	{ name: 'tag02-10-felder', query: 'frames=tag02-10-nodes-aktion' },
	{ name: 'tag02-14-markdown-doc', query: 'frames=tag02-14-weiche&doc=tag02-14-weiche:1' },
	{ name: 'tag04-06-markdown-doc', query: 'frames=tag04-06-ki-apis&doc=tag04-06-ki-apis:1' },
]

const browser = await chromium.launch()
try {
	mkdirSync(ZIEL, { recursive: true })
	for (const a of AUFNAHMEN) {
		const seite = await browser.newPage({
			viewport: { width: a.breite ?? 1440, height: a.hoehe ?? 900 },
			deviceScaleFactor: 2,
		})
		await seite.goto(`${BASIS}${SEITE}?${a.query}`)
		await seite.waitForSelector('.board-frame')
		await seite.waitForFunction(
			() =>
				[...document.querySelectorAll('.board-frame')].every(
					(f) => (f as HTMLElement).dataset.ready === '1',
				),
			undefined,
			{ timeout: 15000 },
		)
		await seite.evaluate(() => document.fonts.ready)
		await seite.waitForTimeout(300)
		const datei = join(ZIEL, `${a.name}.png`)
		await seite.screenshot({ path: datei })
		console.log(datei)
		await seite.close()
	}
} finally {
	await browser.close()
}
