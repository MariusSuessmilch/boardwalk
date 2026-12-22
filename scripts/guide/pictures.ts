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
	openBoardWith,
	printUrl,
	type Account,
} from '../board-e2e/lib/board'
import {
	buildCourse,
	composedPage,
	COURSE,
	EXAMPLE,
	joinAll,
	note,
	onScreen,
	openStage,
	pause,
	PICTURES,
	replaceIn,
	type Color,
	type Crop,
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

/**
 * The part of a picture that matters, for readers on a phone: a whole board is unreadable there. In pixels of the window
 * (left, top, width, height); written as `<name>-small.webp`.
 */
const SMALL: Record<string, Crop> = {
	quiz: [250, 133, 780, 554],
	timer: [780, 8, 492, 250],
	download: [215, 440, 450, 270],
	'trainer-notes': [910, 0, 370, 590],
	'invite-list': [280, 130, 720, 540],
	'next-group': [280, 130, 720, 540],
	language: [380, 110, 520, 590],
	invite: [170, 120, 520, 290],
}

/** Writes a screenshot as WebP, 1600 pixels wide (a phone 780). */
async function save(name: string, png: Buffer, width = 1600) {
	writeFileSync(join(PICTURES, `${name}.webp`), await stage.webp(png, width))
	if (SMALL[name]) {
		// The screenshots have two pixels per pixel of the window
		const crop = SMALL[name].map((n) => n * 2) as Crop
		writeFileSync(join(PICTURES, `${name}-small.webp`), await stage.webp(png, 1000, crop))
	}
	console.log(`${name}.webp`)
}

const shot = async (name: string, page: Page, width?: number) => {
	if (!wanted(name)) return
	await pause(350)
	await save(name, await page.screenshot(), width)
}

/** The top of the board on a phone as `<name>-small.webp`, where a notice of the board has a readable size. */
async function phoneShot(name: string, page: Page) {
	await pause(350)
	await save(
		`${name}-small`,
		await page.screenshot({ clip: { x: 0, y: 0, width: PHONE.width, height: 400 } }),
		1000,
	)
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
	const file = join(stage.temp, `${name}.html`)
	writeFileSync(
		file,
		`${composedPage(`body { width: 1600px; height: ${height}px } ${css}`)}${html}`,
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

/** The three ways to run a board, for the picture "anywhere": where the board runs, and who reaches it from where. */
const LAPTOP = (fill: string) =>
	`<rect x="-44" y="-38" width="88" height="58" rx="5" fill="${fill}"/><path d="M-60 30H60"/>`
const PHONE_ICON = '<rect x="-17" y="-34" width="34" height="64" rx="6" fill="#fff"/>'
const SERVER =
	'<g fill="#1d56c9"><rect x="-54" y="-42" width="108" height="34" rx="4"/><rect x="-54" y="-4" width="108" height="34" rx="4"/></g><path d="M-36 -25h.1M-36 13h.1" stroke="#fff" stroke-width="9"/>'
const at = (x: number, y: number, shape: string) =>
	`<g transform="translate(${x} ${y})">${shape}</g>`
const label = (x: number, y: number, text: string) => `<text x="${x}" y="${y}">${text}</text>`
const area = (y: number, height: number) =>
	`<rect x="2" y="${y}" width="436" height="${height}" fill="#eaf0fc" stroke="none"/>`
const WAYS = [
	{
		title: 'In your network',
		text: 'Everyone sits in the same room or uses the same Wi-Fi.',
		areas: area(2, 316) + label(20, 38, 'Your Wi-Fi'),
		host: LAPTOP('#1d56c9'),
	},
	{
		title: 'With a temporary link',
		text: 'For one online workshop. Your computer stays on.',
		areas:
			area(2, 126) + area(172, 146) + label(20, 38, 'At your place') + label(20, 302, 'Anywhere'),
		host: LAPTOP('#1d56c9'),
	},
	{
		title: 'On a server of your own',
		text: 'For courses that last. A fixed address, day and night.',
		areas: area(172, 146) + label(20, 302, 'Anywhere'),
		host: SERVER,
	},
]
const way = ({ title, text, areas, host }: (typeof WAYS)[number]) =>
	`<section><svg viewBox="0 0 440 320" fill="none" stroke="#11214a" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">${areas}<path d="M220 118V190M90 190V152H350V190" stroke="#1d56c9"/>${at(220, 76, host)}${at(90, 234, LAPTOP('#fff'))}${at(220, 234, PHONE_ICON)}${at(350, 234, LAPTOP('#fff'))}</svg><h2>${title}</h2><p>${text}</p></section>`
const WAYS_CSS =
	"body { display: grid; grid-template-columns: repeat(3, 1fr); gap: 56px; padding: 48px 56px; background: #fff } svg { display: block; width: 100%; margin-bottom: 30px } text { font-size: 21px; fill: #4b5a80; stroke: none } h2 { font: 700 38px/1.15 'Guide heading'; margin-bottom: 10px } p { font-size: 28px }"

try {
	const anna = await createStaff(stack, 'trainer', 'Anna')
	const board = await createCourseBoard(stack, anna, { course: COURSE, group: 'Tuesday evening' })
	for (const group of ['Thursday evening', 'Weekend class'])
		await createCourseBoard(stack, anna, { course: COURSE, group })
	const names = ['Ben', 'Chloe', 'David', 'Emma', 'Femi']
	const accounts = await joinAll(stack, board, anna, names)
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
	const point = await place(ben, '01-welcome', 0.4, 0.7)
	await ben.mouse.move(point.x, point.y)
	await shot('start', trainer)
	await go(phone, '01-welcome')
	await shot('start-phone', phone, 780)
	if (wanted('build'))
		await compose(
			'build',
			790,
			'body { display: grid; grid-template-columns: repeat(4, 1fr); gap: 28px; padding: 40px; align-content: center } img { width: 100%; display: block; box-shadow: 0 1px 6px #11214a33 }',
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
			'body { position: relative } img { position: absolute; width: 1000px; box-shadow: 0 2px 18px #11214a40 } img:first-of-type { left: 48px; top: 48px } img:last-of-type { right: 48px; bottom: 48px }',
			slidePicture(join(stage.temp, 'course'), slide) + slidePicture(folder, slide),
		)
	}
	if (wanted('check-slides')) {
		const folder = join(stage.temp, 'first-draft')
		await buildCourse(folder, (course) =>
			copyFileSync(
				join(EXAMPLE, 'first-draft/folie.html'),
				join(course, 'workshop/03-starter/folie.html'),
			),
		)
		const slide = 'workshop-03-starter'
		await compose(
			'check-slides',
			1010,
			'body { position: relative } img { position: absolute; width: 1060px; box-shadow: 0 2px 18px #11214a40 } img:first-of-type { left: 40px; top: 40px } img:last-of-type { right: 40px; bottom: 40px } p { position: absolute; font-size: 40px; font-weight: 700 } p:first-of-type { left: 1130px; top: 36px } p:last-of-type { right: 1130px; bottom: 36px }',
			`${slidePicture(folder, slide)}${slidePicture(join(stage.temp, 'course'), slide)}<p>Before</p><p>After</p>`,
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
		// A date field follows the language of the computer, not of the page: show it as an English browser does
		await form.locator('input[type="date"]').evaluateAll((fields) => {
			for (const field of fields as HTMLInputElement[]) {
				const date = field.value.split('-').reverse().join('/')
				field.type = 'text'
				field.value = date
			}
		})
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
			[ben, 0.13, 0.48, 'Flat as a pancake', 'black'],
			[chloe, 0.25, 0.51, 'It stuck to everything', 'light-green'],
			[emma, 0.15, 0.7, 'Far too wet', 'orange'],
			[david, 0.44, 0.49, 'Burnt at the bottom', 'blue'],
			[emma, 0.56, 0.47, 'Pale crust', 'orange'],
			[ben, 0.51, 0.7, 'No steam in my oven', 'black'],
			[david, 0.75, 0.48, 'Sour as vinegar', 'blue'],
			[chloe, 0.87, 0.51, 'Big holes on one side', 'light-green'],
		]
		for (const [page, x, y, text, color] of notes)
			await note(page, await place(page, slide, x, y), text, color)
		for (const [page, x, y] of [
			[ben, 0.57, 0.76],
			[chloe, 0.9, 0.67],
			[david, 0.72, 0.65],
			[emma, 0.23, 0.72],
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
			y: slide.y + slide.h * 0.32,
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
		// The board asks once more; after that the phone goes back to the board by itself
		await click(trainer, trainer.getByRole('button', { name: 'Reset' }))
		await trainer.getByRole('button', { name: 'Cancel' }).waitFor()
		await click(trainer, trainer.getByRole('button', { name: 'Reset' }))
		await trainer.getByRole('button', { name: 'Start quiz' }).waitFor()
		await phone.getByRole('button', { name: 'Back to the board' }).waitFor({ state: 'hidden' })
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
			// Two strokes under the title in one go, as a hand draws them
			Array.from({ length: 49 }, (_, i) => {
				const way = i / 24
				const x = way < 1 ? way : 2 - way
				return [
					0.055 + x * 0.255,
					0.178 + way * 0.012 + Math.sin(i * 0.9) * 0.0022 - Math.sin(x * Math.PI) * 0.006,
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
		const area = { x: last.x, y: last.y + last.h + 1000, w: last.w * 1.4, h: last.h * 1.2 }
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
			'body { position: relative } img { position: absolute; width: 900px; background: #fff; box-shadow: 0 2px 18px #11214a40 } img:nth-of-type(1) { right: 48px; top: 48px } img:nth-of-type(2) { left: 350px; top: 120px } img:nth-of-type(3) { left: 48px; bottom: 48px }',
			pages.reverse().join(''),
		)
		await page.close()
	}
	if (wanted('change-slides')) {
		await go(ben, '10-plan')
		await go(phone, '10-plan')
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
		await phone.getByText('The slides were updated.').waitFor()
		await phoneShot('change-slides', phone)
	}
	if (wanted('help')) {
		// The page loads the new slides of the step before by itself
		await emma.getByText('The slides were updated.').waitFor({ state: 'hidden', timeout: 30_000 })
		stack.processes[0].kill('SIGTERM')
		await emma.locator('[data-notice="offline"]').first().waitFor({ timeout: 30_000 })
		await shot('help', emma)
		await phone.locator('[data-notice="offline"]').first().waitFor()
		await phoneShot('help', phone)
	}
} finally {
	await stage.close()
}
