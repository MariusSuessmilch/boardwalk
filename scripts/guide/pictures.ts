/**
 * The pictures of the guide: takes every one from a running board with the example course docs/guide/example/.
 *
 *   npm run guide:pictures                           all pictures → public/guide/pictures/*.webp
 *   npm run guide:pictures -- --only quiz,timer      only these
 *
 * It imports the example course into a temporary folder, starts a board on the ports 8471 and 3471, lets a trainer
 * and five participants work on it through the interface, and takes the pictures in English, 1600 × 1000 pixels. It
 * needs a browser (as the import does) and about a minute. Look at every picture afterwards.
 */
import {
	appendFileSync,
	copyFileSync,
	cpSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { Locator, Page } from 'playwright'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoardWith,
	printUrl,
	type Account,
} from '../board-e2e/lib/board'
import {
	buildCourse,
	COURSE,
	EXAMPLE,
	note,
	onScreen,
	openStage,
	pause,
	PICTURES,
	replaceIn,
	ROOT,
	type Color,
	type DevWindow,
} from './stage'

const VIEW = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 780 }

const { values } = parseArgs({ options: { only: { type: 'string' } } })
const only = values.only?.split(',')
const wanted = (...names: string[]) => !only || names.some((name) => only.includes(name))

const stage = await openStage({ port: 8471, syncPort: 3471 })
const { stack, browser, go, place, frameOf } = stage
mkdirSync(PICTURES, { recursive: true })
const converter = await browser.newPage()

/** Writes a screenshot as WebP, 1600 pixels wide (a phone 780). */
async function save(name: string, png: Buffer, width = 1600) {
	const base64 = await converter.evaluate(
		async ({ png, width }) => {
			const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0))
			const picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
			const canvas = document.createElement('canvas')
			canvas.width = width
			canvas.height = Math.round((picture.height / picture.width) * width)
			const context = canvas.getContext('2d')!
			context.imageSmoothingQuality = 'high'
			context.drawImage(picture, 0, 0, canvas.width, canvas.height)
			return canvas.toDataURL('image/webp', 0.86).split(',')[1]
		},
		{ png: png.toString('base64'), width },
	)
	writeFileSync(join(PICTURES, `${name}.webp`), Buffer.from(base64, 'base64'))
	console.log(`${name}.webp`)
}

const shot = async (name: string, page: Page, width?: number) => {
	if (!wanted(name)) return
	await pause(350)
	await save(name, await page.screenshot(), width)
}

async function open(account: Account, board?: string, touch = false): Promise<Page> {
	const { page } = await openBoardWith(browser, stack, account, {
		board,
		viewport: touch ? PHONE : VIEW,
		contextOptions: touch
			? { deviceScaleFactor: 2, isMobile: true, hasTouch: true }
			: { deviceScaleFactor: 2, locale: 'en-GB' },
	})
	page.setDefaultTimeout(8000)
	return page
}

/** A picture that is composed on a page of its own, 1600 pixels wide. */
async function compose(name: string, height: number, css: string, html: string) {
	const font = (weight: number) =>
		`@font-face { font-family: Guide; font-weight: ${weight}; src: url(${pathToFileURL(
			join(
				ROOT,
				`public/fonts-ofl/atkinson-hyperlegible-next/atkinson-hyperlegible-next-latin-${weight}-normal.woff2`,
			),
		)}) }`
	const file = join(stage.temp, `${name}.html`)
	const base = `* { box-sizing: border-box; margin: 0 } body { width: 1600px; height: ${height}px; font: 400 30px/1.35 Guide; color: #1d1c1a; background: #efedea }`
	writeFileSync(
		file,
		`<!doctype html><meta charset="utf-8"><style>${[400, 600, 700].map(font).join('')}${base}${css}</style>${html}`,
	)
	const page = await browser.newPage({ viewport: { width: 1600, height } })
	await page.goto(pathToFileURL(file).href)
	await page.evaluate(() => document.fonts.ready)
	await save(name, await page.screenshot())
	await page.close()
}
const slidePicture = (folder: string, slug: string) =>
	`<img src="${pathToFileURL(join(folder, 'slides', `${slug}.png`))}" alt="">`

const click = async (page: Page, find: string | Locator) =>
	(typeof find === 'string' ? page.locator(find).first() : find).click()

/** Changes the look of what this person put on the board last. */
const style = (page: Page, props: Record<string, string>) =>
	page.evaluate((props) => {
		const { editor } = (window as unknown as DevWindow).__board
		const id = editor.state.editingId ?? editor.getSelectedShapes()[0]?.id
		if (id) editor.updateShape(id, { props })
	}, props)

/** Takes the focus from a button, so that no picture shows its ring. */
const unfocus = (page: Page) =>
	page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

/** Lets go of a drag of files at a point, as the browser does it. */
async function drop(page: Page, files: string[], at: { x: number; y: number }) {
	const data = files.map((name) => ({
		name,
		type: { pdf: 'application/pdf', jpg: 'image/jpeg', csv: 'text/csv' }[name.split('.')[1]]!,
		base64: readFileSync(join(EXAMPLE, 'files', name)).toString('base64'),
	}))
	await page.evaluate(
		({ data, at }) => {
			const transfer = new DataTransfer()
			for (const { name, type, base64 } of data) {
				const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
				transfer.items.add(new File([bytes], name, { type }))
			}
			const target = document.elementFromPoint(at.x, at.y) ?? document.body
			for (const type of ['dragenter', 'dragover', 'drop']) {
				const place = { clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }
				target.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, ...place }))
			}
		},
		{ data, at },
	)
}

/** The three ways to run a board, for the picture "anywhere". */
const LAPTOP =
	'<rect x="8" y="14" width="84" height="54" rx="6" fill="#fff"/><path d="M0 76h100l-6 10H6z" fill="#1d1c1a"/><rect x="22" y="28" width="34" height="8" rx="3" fill="#1d56c9" stroke="none"/><rect x="22" y="44" width="56" height="8" rx="3" fill="#cfcac4" stroke="none"/>'
const PERSON =
	'<circle cx="24" cy="16" r="13" fill="#fff"/><path d="M2 60c0-16 9-25 22-25s22 9 22 25z" fill="#fff"/>'
const put = (x: number, y: number, shape: string, scale = 1) =>
	`<g transform="translate(${x} ${y}) scale(${scale})">${shape}</g>`
const LINE = 'fill="none" stroke="#1d56c9" stroke-width="5" stroke-dasharray="2 12"'
const WAYS = [
	{
		title: 'In your network',
		text: 'Everyone sits in the same room or uses the same Wi-Fi.',
		drawing:
			`<path d="M20 116 220 18l200 98v156H20z" fill="#e8effc" stroke="none"/><path d="M134 176h64M242 176h64" ${LINE}/>` +
			put(28, 142, PERSON, 1.2) +
			put(170, 134, LAPTOP) +
			put(330, 142, PERSON, 1.2),
	},
	{
		title: 'With a temporary link',
		text: 'For one online workshop. Your computer stays on.',
		drawing:
			`<path d="M128 206c50 0 46-84 92-96M250 110c50 12 40 96 92 96" ${LINE}/>` +
			'<path d="M178 122a30 30 0 0 1 4-60 46 46 0 0 1 86-6 34 34 0 0 1 2 66z" fill="#e8effc"/>' +
			put(16, 162, LAPTOP) +
			put(346, 164, PERSON, 1.2),
	},
	{
		title: 'On a server of your own',
		text: 'For courses that last. A fixed address, day and night.',
		drawing:
			`<path d="M96 176h78M266 176h78" ${LINE}/>` +
			'<rect x="176" y="70" width="88" height="194" rx="10" fill="#e8effc"/><path d="M176 134h88M176 200h88"/><g fill="#147a43" stroke="none"><circle cx="198" cy="102" r="8"/><circle cx="198" cy="167" r="8"/><circle cx="198" cy="232" r="8"/></g>' +
			put(24, 142, PERSON, 1.2) +
			put(354, 142, PERSON, 1.2),
	},
]
const way = ({ title, text, drawing }: (typeof WAYS)[number]) =>
	`<section><svg viewBox="0 0 440 280" stroke="#1d1c1a" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">${drawing}</svg><h2>${title}</h2><p>${text}</p></section>`
const WAYS_CSS =
	'body { display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; padding: 40px } section { background: #fff; border-radius: 16px; padding: 36px 36px 30px } svg { display: block; width: 100%; margin-bottom: 28px } h2 { font-size: 36px; line-height: 1.2; margin-bottom: 12px }'

try {
	const anna = await createStaff(stack, 'trainer', 'Anna')
	const board = await createCourseBoard(stack, anna, { course: COURSE, group: 'Tuesday evening' })
	for (const group of ['Thursday evening', 'Weekend class'])
		await createCourseBoard(stack, anna, { course: COURSE, group })
	const names = ['Ben', 'Chloe', 'David', 'Emma', 'Femi']
	const accounts = await Promise.all(names.map((name) => joinAsGuest(stack, board, name)))
	const [trainer, ben, chloe, david, emma] = await Promise.all([
		open(anna, board.id),
		...accounts.slice(0, 4).map((account) => open(account)),
	])
	const phone = await open(accounts[4], undefined, true)
	const group = [ben, chloe, david, emma]
	const everyone = [trainer, ...group]
	const all = (slide: string) => Promise.all(everyone.map((page) => go(page, slide)))

	// Start
	await all('01-welcome')
	const point = await place(ben, '01-welcome', 0.42, 0.62)
	await ben.mouse.move(point.x, point.y)
	await shot('start', trainer)
	if (wanted('build'))
		await compose(
			'build',
			790,
			'body { display: grid; grid-template-columns: repeat(4, 1fr); gap: 28px; padding: 40px; align-content: center } img { width: 100%; display: block; border-radius: 8px; box-shadow: 0 2px 10px #0002 }',
			stage.frames
				.map((frame) => slidePicture(join(stage.temp, 'course'), frame.folie!.replace('/', '-')))
				.join(''),
		)
	if (wanted('your-look')) {
		const folder = join(stage.temp, 'second-look')
		await buildCourse(folder, (course) => {
			const look = join(EXAMPLE, 'second-look')
			appendFileSync(join(course, 'course.css'), readFileSync(join(look, 'look.css'), 'utf8'))
			copyFileSync(join(look, 'logo.svg'), join(course, 'logo.svg'))
			replaceIn(
				join(course, 'workshop/01-welcome/folie.html'),
				'</body>',
				'<img class="logo" src="../../logo.svg" alt="Crumb school of bread" /></body>',
			)
		})
		const slide = 'workshop-01-welcome'
		await compose(
			'your-look',
			820,
			'body { position: relative } img { position: absolute; width: 1000px; border-radius: 12px; box-shadow: 0 4px 24px #0003 } img:first-of-type { left: 48px; top: 48px } img:last-of-type { right: 48px; bottom: 48px }',
			slidePicture(join(stage.temp, 'course'), slide) + slidePicture(folder, slide),
		)
	}
	if (wanted('anywhere')) await compose('anywhere', 620, WAYS_CSS, WAYS.map(way).join(''))
	if (wanted('invite')) {
		const context = await browser.newContext({
			viewport: { width: 860, height: 520 },
			deviceScaleFactor: 2,
			locale: 'en-GB',
		})
		const page = await context.newPage()
		await page.goto(board.linkUrl)
		await page.getByRole('textbox').pressSequentially('Ben')
		await shot('invite', page)
		await context.close()
	}
	if (wanted('invite-list', 'next-group')) {
		await click(trainer, '[data-board-menu]')
		await click(trainer, '[data-menu="kurs-boards"]')
		await trainer.locator('[data-kb-kopieren]').first().waitFor()
		await shot('invite-list', trainer)
		await click(trainer, '[data-kb-neu]')
		const form = trainer.locator('.kb-form, form').first()
		await form.waitFor()
		await form.locator('input').last().fill('Friday afternoon')
		await shot('next-group', trainer)
		await trainer.keyboard.press('Escape')
		await trainer.keyboard.press('Escape')
		await unfocus(trainer)
	}

	// On a slide
	if (wanted('sticky-notes', 'pdf')) {
		const slide = '02-lastbread'
		await all(slide)
		const notes: [Page, number, number, string, Color][] = [
			[ben, 0.12, 0.56, 'Flat as a pancake', 'black'],
			[chloe, 0.23, 0.6, 'It stuck to everything', 'light-green'],
			[emma, 0.14, 0.77, 'Far too wet', 'orange'],
			[david, 0.44, 0.57, 'Burnt at the bottom', 'blue'],
			[emma, 0.55, 0.55, 'Pale crust', 'orange'],
			[ben, 0.51, 0.77, 'No steam in my oven', 'black'],
			[david, 0.75, 0.56, 'Sour as vinegar', 'blue'],
			[chloe, 0.86, 0.6, 'Big holes on one side', 'light-green'],
		]
		for (const [page, x, y, text, color] of notes)
			await note(page, await place(page, slide, x, y), text, color)
		for (const [page, x, y] of [
			[ben, 0.57, 0.83],
			[chloe, 0.87, 0.76],
			[david, 0.71, 0.72],
			[emma, 0.22, 0.76],
		] as const) {
			const to = await place(page, slide, x, y)
			await page.mouse.move(to.x, to.y)
		}
		await shot('sticky-notes', trainer)
	}
	if (wanted('video')) {
		await go(ben, '07-video')
		await shot('video', ben)
	}
	if (wanted('copy-text', 'download')) {
		await go(ben, '10-plan')
		await ben
			.locator('.kt-knopf')
			.first()
			.hover()
			.catch(() => {})
		await shot('copy-text', ben)
		const slide = frameOf('10-plan')
		await ben.mouse.move(5, 5)
		await ben.evaluate((box) => (window as unknown as DevWindow).__board.fitBox(box, false), {
			x: slide.x - slide.w * 0.08,
			y: slide.y + slide.h * 0.42,
			w: slide.w * 0.86,
			h: slide.h * 0.94,
		})
		await shot('download', ben)
	}
	if (wanted('exercise')) {
		await go(chloe, '08-rise')
		await click(chloe, '[data-interaktiv-start]')
		await chloe.waitForTimeout(700)
		await shot('exercise', chloe)
		await chloe.keyboard.press('Escape')
	}
	if (wanted('drawing')) {
		await go(ben, '09-timeline')
		await shot('drawing', ben)
	}
	if (wanted('trainer-notes')) {
		await go(trainer, '04-feeding')
		await click(trainer, '[data-leitfaden]')
		await trainer.locator('[data-leitfaden-text]').waitFor()
		await pause(400)
		await shot('trainer-notes', trainer)
		await click(trainer, '[data-leitfaden]')
	}
	if (wanted('quiz', 'quiz-phone')) {
		await all('11-quiz')
		await click(trainer, trainer.getByRole('button', { name: 'Start quiz' }))
		const answer = async (page: Page, option: number) => {
			await page.locator(`button[data-quiz-antwort="${option}"]`).first().click()
		}
		await phone.locator('button[data-quiz-antwort="1"]').first().waitFor()
		await Promise.all([answer(ben, 1), answer(chloe, 1), answer(david, 0), answer(emma, 1)])
		// Their pointers would cover the answers: they look at another slide
		await Promise.all(
			group.map(async (page) => {
				await go(page, '09-timeline')
				await page.mouse.move(VIEW.width / 2, VIEW.height / 2)
			}),
		)
		await phone.locator('button[data-quiz-antwort="1"]').first().tap()
		await shot('quiz-phone', phone, 780)
		await click(trainer, trainer.getByRole('button', { name: 'Show answer' }))
		await trainer.mouse.move(5, 5)
		await pause(700)
		await shot('quiz', trainer)
		await click(trainer, trainer.getByRole('button', { name: 'Reset' }))
	}

	// In the workshop
	if (wanted('timer')) {
		await go(trainer, '02-lastbread')
		await click(trainer, '[data-kurs-timer]')
		await click(trainer, trainer.locator('.kurs-timer-presets button', { hasText: /^5/ }))
		await click(trainer, '[data-kurs-timer-toggle]')
		await pause(1200)
		if (!(await trainer.locator('[data-kurs-timer-toggle]').isVisible()))
			await click(trainer, '[data-kurs-timer]')
		await shot('timer', trainer)
		await click(trainer, trainer.getByRole('button', { name: 'Reset timer' }))
		await trainer.keyboard.press('Escape')
	}
	if (wanted('tools')) {
		const last = frameOf('12-next')
		const area = { x: last.x, y: last.y - last.h * 1.6, w: last.w, h: last.h }
		await Promise.all(
			[trainer, ben, chloe, david].map((page) =>
				page.evaluate((box) => (window as unknown as DevWindow).__board.fitBox(box, false), area),
			),
		)
		const at = (page: Page, x: number, y: number) =>
			onScreen(page, area.x + area.w * x, area.y + area.h * y)
		const drag = async (
			page: Page,
			key: string,
			points: readonly (readonly [number, number])[],
		) => {
			await page.keyboard.press(key)
			for (const [i, [x, y]] of points.entries()) {
				const to = await at(page, x, y)
				await page.mouse.move(to.x, to.y, { steps: 3 })
				if (i === 0) await page.mouse.down()
			}
			await page.mouse.up()
		}
		const box = async (key: string, x: number, text: string, color: Color) => {
			await drag(ben, key, [
				[x, 0.36],
				[x + 0.22, 0.58],
			])
			await style(ben, { color, fill: 'semi', size: 'l' })
			const middle = await at(ben, x + 0.11, 0.47)
			await ben.mouse.dblclick(middle.x, middle.y)
			await ben.keyboard.type(text)
			await ben.keyboard.press('Escape')
			await ben.keyboard.press('Escape')
		}
		await chloe.keyboard.press('t')
		const title = await at(chloe, 0.05, 0.12)
		await chloe.mouse.click(title.x, title.y)
		await chloe.keyboard.type('Our plan for Saturday')
		await style(chloe, { size: 'xl' })
		await chloe.keyboard.press('Escape')
		await chloe.keyboard.press('Escape')
		await box('r', 0.05, 'Mix the dough', 'blue')
		await box('r', 0.38, 'Let it rise', 'blue')
		await box('o', 0.72, 'Bake', 'orange')
		for (const x of [0.27, 0.6])
			await drag(ben, 'a', [
				[x - 0.02, 0.47],
				[x + 0.13, 0.47],
			])
		await note(chloe, await at(chloe, 0.16, 0.8), 'I bring the flour', 'light-green')
		await note(david, await at(david, 0.49, 0.8), 'Who has a big pot?', 'black')
		await drag(
			david,
			'd',
			Array.from({ length: 41 }, (_, i) => {
				const angle = (i / 39) * Math.PI * 2 - 1.8
				return [
					0.83 + Math.cos(angle) * (0.135 + i * 0.0004),
					0.47 + Math.sin(angle) * 0.19,
				] as const
			}),
		)
		await david.keyboard.press('v')
		for (const [page, x, y] of [
			[ben, 0.7, 0.66],
			[chloe, 0.24, 0.84],
			[david, 0.58, 0.8],
		] as const) {
			await page.keyboard.press('Escape')
			const to = await at(page, x, y)
			await page.mouse.move(to.x, to.y)
		}
		await shot('tools', trainer)
	}
	if (wanted('hide-slides')) {
		await go(trainer, '05-problems')
		await go(emma, '05-problems')
		await click(trainer, '[data-kurs-hide]')
		await emma.locator('[data-kurs-cover]').first().waitFor()
		await shot('hide-slides', emma)
		await click(trainer, '[data-kurs-hide]')
	}
	if (wanted('files')) {
		const last = frameOf('12-next')
		const area = { x: last.x, y: last.y + last.h + 700, w: last.w * 1.4, h: last.h * 1.2 }
		await david.evaluate((box) => (window as unknown as DevWindow).__board.fitBox(box, false), area)
		const at = (x: number, y: number) => onScreen(david, area.x + area.w * x, area.y + area.h * y)
		await drop(david, ['loaf.jpg'], await at(0.18, 0.5))
		await pause(1200)
		await david.evaluate(() => {
			const { editor } = (window as unknown as DevWindow).__board
			const [photo] = editor.getSelectedShapes()
			const { w, h } = photo.props as { w: number; h: number }
			const smaller = {
				props: { w: w * 0.66, h: h * 0.66 },
				x: photo.x + w * 0.17,
				y: photo.y + h * 0.17,
			}
			editor.updateShape(photo.id, smaller)
		})
		await drop(david, ['recipe.pdf'], await at(0.55, 0.5))
		await pause(1500)
		await drop(david, ['baking-log.csv'], await at(0.88, 0.5))
		await pause(1500)
		await david.keyboard.press('Escape')
		await shot('files', david)
	}
	if (wanted('language')) {
		await go(trainer, '01-welcome')
		await click(trainer, '[data-board-menu]')
		await click(trainer, '[data-menu="settings"]')
		await trainer.locator('[data-settings-language]').waitFor()
		await shot('language', trainer)
		await trainer.keyboard.press('Escape')
	}
	if (wanted('pdf')) {
		const page = await trainer.context().newPage()
		await page.goto(printUrl(stack, board, stage.frames[0].gruppe))
		await page.waitForSelector('[data-testid="druck-status"][data-state="ready"]', {
			state: 'attached',
			timeout: 20_000,
		})
		await pause(1500)
		// Three pages of the PDF, laid out next to each other
		const pages = await Promise.all(
			[1, 0, 8].map(async (n) => {
				const png = await page.locator('.druck-seite').nth(n).screenshot()
				return `<img src="data:image/png;base64,${png.toString('base64')}" alt="">`
			}),
		)
		await compose(
			'pdf',
			760,
			'body { position: relative } img { position: absolute; width: 900px; border: 1px solid #cfcac4; background: #fff; box-shadow: 0 4px 24px #0003 } img:nth-of-type(1) { right: 48px; top: 48px } img:nth-of-type(2) { left: 350px; top: 120px } img:nth-of-type(3) { left: 48px; bottom: 48px }',
			pages.reverse().join(''),
		)
		await page.close()
	}
	if (wanted('change-slides')) {
		await go(ben, '10-plan')
		await ben.keyboard.press('n')
		const at = await place(ben, '10-plan', 0.8, 0.75)
		await ben.mouse.click(at.x, at.y)
		await ben.keyboard.type('Buy flour on Thursday')
		const changed = await buildCourse(join(stage.temp, 'changed'), (course) =>
			replaceIn(join(course, 'workshop/10-plan/folie.html'), 'Sunday 9 am', 'Sunday 10 am'),
		)
		cpSync(changed, stage.built, { recursive: true })
		const answer = await fetch(`${stack.syncUrl}/board/kurs-boards/${board.id}/slides`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${anna.token}` },
		})
		if (!((await answer.json()) as { updated?: boolean }).updated) throw new Error('No new slides')
		await ben.getByText('The slides were updated.').waitFor()
		await shot('change-slides', ben)
	}
	if (wanted('help')) {
		// The page loads the new slides of the step before by itself
		await emma.getByText('The slides were updated.').waitFor({ state: 'hidden', timeout: 30_000 })
		stack.processes[0].kill('SIGTERM')
		await emma.locator('[data-notice="offline"]').first().waitFor({ timeout: 30_000 })
		await shot('help', emma)
	}
} finally {
	await stage.close()
}
