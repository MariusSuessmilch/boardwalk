/**
 * Pictures of a running board, as the trainer and as a participant see it, for an agent that hands a course over.
 *
 *   npm run look -- --course <id> --group "<name>" --to <folder> [--port 8400]
 *
 * It opens the links that `npm start` printed in a browser without a window: the trainer's link (`trainer.png`) and the
 * link of the group on a laptop (`guest-01.png` and so on, one per slide, `guest-08-open.png` with the exercise of the
 * slide running) and on a phone (`phone.png`). It joins under the name "Preview", changes nothing on the board and
 * leaves again.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { BrowserContextOptions, Locator, Page } from 'playwright'
import { createSessionToken, listUsers } from '../server/auth.js'
import { startBrowser } from './board-content/render'

const { values } = parseArgs({
	options: {
		course: { type: 'string' },
		group: { type: 'string', default: 'Team' },
		to: { type: 'string' },
		port: { type: 'string', default: '8400' },
	},
})
if (!values.course || !values.to) {
	console.error('Usage: npm run look -- --course <id> --group "<name>" --to <folder>')
	process.exit(2)
}
const base = `http://localhost:${values.port}`
const folder = resolve(values.to)
const trainer = listUsers().find((user) => user.role === 'trainer')
const token = trainer && createSessionToken(trainer.email, trainer.role, trainer.name)
const answer = await fetch(`${base}/board/kurs-boards`, {
	headers: { Authorization: `Bearer ${token}` },
}).catch(() => null)
if (!trainer || !answer?.ok) {
	console.error(`Boardwalk is not running on port ${values.port}. Start it with: npm start`)
	process.exit(1)
}
const { boards } = (await answer.json()) as {
	boards: { id: string; name: string; modul: string; gruppe: string; link: { token: string } }[]
}
const board = boards.find((b) => b.modul === values.course && b.gruppe === values.group)
if (!board) {
	console.error(`There is no board of the course "${values.course}" for "${values.group}".`)
	process.exit(1)
}

mkdirSync(folder, { recursive: true })
const browser = await startBrowser()
const errors: string[] = []

async function open(options: BrowserContextOptions, address: string): Promise<Page> {
	const page = await (await browser.newContext(options)).newPage()
	page.on('pageerror', (error) => errors.push(error.message))
	await page.goto(address)
	return page
}

/** Joins with the group link and waits until the first slide stands. */
async function joinGroup(options: BrowserContextOptions): Promise<Page> {
	const page = await open(options, `${base}/g/${board!.link.token}`)
	await page.getByRole('textbox').fill('Preview')
	await page.keyboard.press('Enter')
	await page.locator('[data-nav-next]').waitFor()
	return page
}

/** On the slide in the middle, not on a neighbour that is only half in the window. */
async function inWindow(button: Locator): Promise<boolean> {
	const box = await button.boundingBox()
	const width = button.page().viewportSize()?.width ?? 0
	return !!box && box.x > width * 0.1 && box.x + box.width < width * 0.9
}

try {
	const laptop = { viewport: { width: 1440, height: 900 } }
	const next = encodeURIComponent(`/?board=${board.id}`)
	await Promise.all([
		(async () => {
			const page = await open(
				laptop,
				`${base}/auth/invite?token=${trainer.inviteToken}&next=${next}`,
			)
			await page.locator('[data-nav-next]').waitFor()
			await page.locator('[data-nav-next]').click()
			await page.waitForTimeout(1500)
			await page.screenshot({ path: join(folder, 'trainer.png') })
		})(),
		(async () => {
			const page = await joinGroup({
				viewport: { width: 390, height: 844 },
				isMobile: true,
				hasTouch: true,
				deviceScaleFactor: 2,
			})
			await page.locator('[data-nav-next]').click()
			await page.waitForTimeout(1500)
			await page.screenshot({ path: join(folder, 'phone.png') })
		})(),
		(async () => {
			const page = await joinGroup(laptop)
			const button = page.locator('[data-nav-next]')
			for (let n = 1; await button.isEnabled(); n++) {
				await button.click()
				await page.waitForTimeout(n === 1 ? 1500 : 700)
				const picture = join(folder, `guest-${String(n).padStart(2, '0')}`)
				await page.screenshot({ path: `${picture}.png` })
				const start = page.locator('[data-interaktiv-start]:visible').first()
				if (!(await start.isVisible()) || !(await inWindow(start))) continue
				await start.click()
				await page.waitForTimeout(700)
				await page.screenshot({ path: `${picture}-open.png` })
				await page.keyboard.press('Escape')
			}
		})(),
	])
} finally {
	await browser.close()
}
console.log(`${board.name}: trainer.png, phone.png and one guest-….png per slide in ${folder}`)
if (errors.length > 0) {
	console.error(`The page reported errors:\n${[...new Set(errors)].join('\n')}`)
	process.exit(1)
}
