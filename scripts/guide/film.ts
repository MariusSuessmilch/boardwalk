/**
 * The film of the guide: about 35 seconds without sound that show the way from the prompt to the workshop.
 *
 *   npm run guide:film      → public/guide/pictures/tour.mp4 and tour.webp, and the film of the demo course
 *
 * It starts the same board as the pictures (ports 8472 and 3472), records the windows of the people while they work,
 * and puts the scenes together with a caption above each one. It needs a browser and ffmpeg, and about two minutes.
 * Look at the film afterwards.
 */
import { execFile } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Browser, Page } from 'playwright'
import {
	createCourseBoard,
	createStaff,
	joinAsGuest,
	openBoardWith,
	type Account,
} from '../board-e2e/lib/board'
import { composedPage, COURSE, note, openStage, pause, PICTURES, ROOT, type Point } from './stage'

const run = promisify(execFile)
const FPS = 25
/** The film, the window in it (its page is laid out smaller, so that everything in it is larger), the phone. */
const FILM = { width: 1280, height: 720 }
const WINDOW = { x: 80, y: 80, width: 1120, height: 630 }
const PAGE = { width: 960, height: 540 }
const PHONE = { x: 930, y: 132, width: 272, height: 544 }
const PHONE_PAGE = { width: 360, height: 720 }
const FADE = 0.35

const PROMPT =
	'Build a board for my workshop with Boardwalk. Topic: baking sourdough bread at home. Group: 12 beginners, two hours. Include a quiz, an exercise with sticky notes, and short notes for me as the trainer.'

const stage = await openStage({ port: 8472, syncPort: 3472 })
const { stack, browser, temp, go, place } = stage

/** A pointer that is drawn into the page, because a recording does not show the real one. */
const drawPointer = (page: Page) =>
	page.evaluate(() => {
		const pointer = document.createElement('div')
		pointer.id = 'film-pointer'
		pointer.style.cssText =
			'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-50px,-50px)'
		pointer.innerHTML =
			'<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2v22l6-5.500 4 9 4-1.800-4-8.700h8z" fill="#1d1c1a" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>'
		document.documentElement.append(pointer)
	})

/** Moves the pointer of a page to a point as a hand does it. */
async function glide(page: Page, to: Point, ms = 700) {
	await page.evaluate(
		({ to, ms }) => {
			const pointer = document.getElementById('film-pointer')!
			pointer.style.transition = `transform ${ms}ms cubic-bezier(0.4, 0, 0.2, 1)`
			pointer.style.transform = `translate(${to.x - 3}px, ${to.y - 2}px)`
		},
		{ to, ms },
	)
	await pause(ms)
	await page.mouse.move(to.x, to.y)
}
async function glideTo(page: Page, find: string, ms?: number) {
	const box = await page.locator(find).first().boundingBox()
	if (!box) throw new Error(`Not visible: ${find}`)
	const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
	await glide(page, to, ms)
	await pause(150)
	return to
}
async function press(page: Page, find: string, ms?: number) {
	const at = await glideTo(page, find, ms)
	await page.mouse.click(at.x, at.y)
}

interface Clip {
	list: string
	seconds: number
}

/** Records a page while `act` runs. The browser sends a picture whenever something changes. */
async function record(page: Page, act: () => Promise<void>): Promise<Clip> {
	const folder = join(temp, `clip-${++clips}`)
	mkdirSync(folder)
	const pictures: { file: string; at: number }[] = []
	const session = await page.context().newCDPSession(page)
	session.on('Page.screencastFrame', ({ data, sessionId }) => {
		const file = join(folder, `${pictures.length}.jpg`)
		writeFileSync(file, Buffer.from(data, 'base64'))
		pictures.push({ file, at: Date.now() / 1000 })
		void session.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
	})
	await session.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
	while (pictures.length === 0) await pause(20)
	const start = pictures[0].at
	await act()
	const end = Date.now() / 1000
	await session.send('Page.stopScreencast')
	await session.detach()
	const lines = pictures.map(
		({ file, at }, i) =>
			`file '${file}'\nduration ${Math.max(0.001, (pictures[i + 1]?.at ?? end) - at).toFixed(3)}`,
	)
	const list = join(folder, 'list.txt')
	writeFileSync(list, `${lines.join('\n')}\nfile '${pictures.at(-1)!.file}'\n`)
	return { list, seconds: end - start }
}
let clips = 0

/** A page of our own as a file, for the prompt, the captions and the end. */
async function composed(name: string, css: string, html: string, size = PAGE): Promise<Page> {
	const file = join(temp, `${name}.html`)
	writeFileSync(file, composedPage(css) + html)
	const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2 })
	const page = await context.newPage()
	await page.goto(pathToFileURL(file).href)
	await page.evaluate(() => document.fonts.ready)
	return page
}

async function open(account: Account, board?: string, phone = false): Promise<Page> {
	const { page } = await openBoardWith(browser as Browser, stack, account, {
		board,
		viewport: phone ? PHONE_PAGE : PAGE,
		contextOptions: phone
			? { deviceScaleFactor: 2, isMobile: true, hasTouch: true }
			: { deviceScaleFactor: 2, locale: 'en-GB' },
	})
	page.setDefaultTimeout(8000)
	if (!phone) await drawPointer(page)
	return page
}

/** The still parts of a scene: everything around the window with the caption, and the phone around its screen. */
const HOLE = `position: absolute; left: ${WINDOW.x}px; top: ${WINDOW.y}px; width: ${WINDOW.width}px; height: ${WINDOW.height}px; border-radius: 4px; box-shadow: 0 0 0 1.500px #cddbf7, 0 0 0 2000px #eaf0fc`
async function around(name: string, caption: string): Promise<string> {
	const page = await composed(
		name,
		`html, body { background: transparent; overflow: hidden } div { ${HOLE} } p { position: absolute; left: 0; right: 0; top: 0; height: ${WINDOW.y}px; display: grid; place-content: center; font: 700 38px/1 'Guide heading' }`,
		`<div></div><p>${caption}</p>`,
		FILM,
	)
	return still(page, name)
}
async function still(page: Page, name: string): Promise<string> {
	const file = join(temp, `${name}.png`)
	await page.screenshot({ path: file, omitBackground: true, scale: 'css' })
	await page.context().close()
	return file
}

interface Scene {
	caption: string
	clip: Clip
	phone?: Clip
}
const scenes: Scene[] = []

try {
	const anna = await createStaff(stack, 'trainer', 'Anna')
	const board = await createCourseBoard(stack, anna, { course: COURSE, group: 'Tuesday evening' })
	const names = ['Chloe', 'David', 'Emma', 'Femi']
	const accounts = await Promise.all(names.map((name) => joinAsGuest(stack, board, name)))
	const [trainer, chloe, david, emma] = await Promise.all([
		open(anna, board.id),
		...accounts.slice(0, 3).map((account) => open(account)),
	])
	const phone = await open(accounts[3], undefined, true)

	// 1 The prompt
	const chat = await composed(
		'prompt',
		'body { height: 540px; padding: 56px 90px; display: flex; flex-direction: column; gap: 26px; background: #fff } .you { align-self: flex-end; width: 700px; min-height: 252px; background: #eaf0fc; border-radius: 4px; padding: 26px 32px; font-size: 28px } .agent { align-self: flex-start; border: 2px solid #cddbf7; border-radius: 4px; padding: 20px 28px; font-size: 27px; opacity: 0; transition: opacity 0.3s }',
		'<div class="you"></div><div class="agent">I am planning the slides and will look at a picture of each one.</div>',
	)
	scenes.push({
		caption: 'Tell your agent what you need',
		clip: await record(chat, async () => {
			await pause(300)
			for (let i = 0; i <= PROMPT.length; i += 3) {
				await chat.evaluate(
					(text) => {
						document.querySelector('.you')!.textContent = text
					},
					PROMPT.slice(0, i + 3),
				)
				await pause(46)
			}
			await pause(500)
			await chat.evaluate(() => {
				document.querySelector<HTMLElement>('.agent')!.style.opacity = '1'
			})
			await pause(1500)
		}),
	})

	// 2 The slides
	const slides = stage.frames.map((frame) =>
		pathToFileURL(join(temp, 'course/slides', `${frame.folie!.replace('/', '-')}.png`)),
	)
	const grid = await composed(
		'slides',
		'body { height: 540px; padding: 26px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 18px; align-content: center } img { width: 100%; display: block; box-shadow: 0 1px 6px #11214a33; opacity: 0; transform: scale(0.9); transition: opacity 0.35s, transform 0.35s } img.on { opacity: 1; transform: none }',
		slides.map((url) => `<img src="${url}" alt="">`).join(''),
	)
	scenes.push({
		caption: 'It builds the slides in 10 to 20 minutes',
		clip: await record(grid, async () => {
			await pause(300)
			for (let i = 0; i < slides.length; i++) {
				await grid.evaluate((i) => document.images[i].classList.add('on'), i)
				await pause(190)
			}
			await pause(1500)
		}),
	})

	// 3 The group joins
	await Promise.all([chloe, david, emma, trainer].map((page) => go(page, '02-lastbread')))
	const guest = await browser.newContext({
		viewport: PAGE,
		deviceScaleFactor: 2,
		locale: 'en-GB',
	})
	const ben = await guest.newPage()
	ben.setDefaultTimeout(8000)
	await ben.goto(board.linkUrl)
	await ben.getByRole('textbox').waitFor()
	await drawPointer(ben)
	scenes.push({
		caption: 'Your group joins with a link, without an account',
		clip: await record(ben, async () => {
			await pause(500)
			await ben.getByRole('textbox').pressSequentially('Ben', { delay: 160 })
			await press(ben, 'button[type="submit"]', 500)
			await ben.locator('[data-board-menu]').waitFor()
			await ben.waitForFunction(() => '__board' in window)
			await pause(2200)
		}),
	})

	// 4 Sticky notes
	const slide = '02-lastbread'
	await go(ben, slide)
	const write = async (
		page: Page,
		wait: number,
		notes: [number, number, string, Parameters<typeof note>[3]][],
	) => {
		await pause(wait)
		for (const [x, y, text, color] of notes) {
			const at = await place(page, slide, x, y)
			await page.mouse.move(at.x, at.y, { steps: 22 })
			await note(page, at, text, color, 55)
			await pause(250)
		}
		// Beside the last note, so that no pointer covers the line of text at the bottom of the slide
		const [x, y] = notes.at(-1)!
		const away = await place(page, slide, x + 0.07, y > 0.6 ? y + 0.03 : y + 0.13)
		await page.mouse.move(away.x, away.y, { steps: 12 })
	}
	scenes.push({
		caption: 'Everyone writes on the board at the same time',
		clip: await record(trainer, async () => {
			await Promise.all([
				write(ben, 200, [
					[0.13, 0.48, 'Flat as a pancake', 'black'],
					[0.51, 0.7, 'No steam in my oven', 'black'],
				]),
				write(chloe, 700, [
					[0.25, 0.51, 'It stuck to everything', 'light-green'],
					[0.87, 0.51, 'Big holes on one side', 'light-green'],
				]),
				write(david, 1000, [
					[0.44, 0.49, 'Burnt at the bottom', 'blue'],
					[0.75, 0.48, 'Sour as vinegar', 'blue'],
				]),
				write(emma, 1500, [
					[0.56, 0.47, 'Pale crust', 'orange'],
					[0.15, 0.7, 'Far too wet', 'orange'],
				]),
			])
			await pause(1300)
		}),
	})

	// 5 The quiz
	await Promise.all([trainer, ben, chloe, david, emma, phone].map((page) => go(page, '11-quiz')))
	await pause(500)
	const group = [ben, chloe, david, emma]
	await Promise.all(group.map((page) => page.mouse.move(2, 2)))
	let phoneClip: Clip | undefined
	const answer = (page: Page, option: number) =>
		page.locator(`button[data-quiz-antwort="${option}"]`).first()
	const quiz = await record(trainer, async () => {
		phoneClip = await record(phone, async () => {
			await pause(300)
			const start = trainer.getByRole('button', { name: 'Start quiz' })
			const box = (await start.boundingBox())!
			await glide(trainer, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
			await start.click()
			const onPhone = phone.locator('[data-quiz-sheet] button[data-quiz-antwort="1"]')
			await onPhone.waitFor()
			await pause(1500)
			for (const [i, page] of group.entries()) {
				await answer(page, i === 2 ? 0 : 1).click()
				await pause(260)
			}
			// Their pointers would cover the answers
			await Promise.all(
				group.map(async (page) => {
					await go(page, '09-timeline')
					await page.mouse.move(PAGE.width / 2, PAGE.height / 2)
				}),
			)
			await onPhone.tap()
			await pause(900)
			const show = trainer.getByRole('button', { name: 'Show answer' })
			const place = (await show.boundingBox())!
			await glide(trainer, { x: place.x + place.width / 2, y: place.y + place.height / 2 }, 500)
			await show.click()
			await pause(2600)
		})
	})
	scenes.push({
		caption: 'Everyone answers the quiz on their own device',
		clip: quiz,
		phone: phoneClip,
	})

	// 6 The exercise
	await go(chloe, '08-rise')
	await pause(400)
	scenes.push({
		caption: 'An exercise lets people try things out',
		clip: await record(chloe, async () => {
			await pause(300)
			await press(chloe, '[data-interaktiv-start]', 600)
			await pause(700)
			const frame = chloe.frameLocator('iframe').first()
			const slider = frame.locator('input[type="range"]').first()
			const box = (await slider.boundingBox())!
			const y = box.y + box.height / 2
			await glide(chloe, { x: box.x + box.width * 0.47, y }, 600)
			await chloe.mouse.down()
			for (let i = 0; i <= 40; i++) {
				const x = box.x + box.width * (0.47 + 0.42 * Math.sin((i / 40) * Math.PI * 0.5))
				await chloe.mouse.move(x, y)
				await chloe.evaluate(
					({ x, y }) => {
						const pointer = document.getElementById('film-pointer')!
						pointer.style.transition = 'none'
						pointer.style.transform = `translate(${x - 3}px, ${y - 2}px)`
					},
					{ x, y },
				)
				await pause(30)
			}
			await chloe.mouse.up()
			await pause(1600)
		}),
	})

	// 7 The end
	const logo = pathToFileURL(join(ROOT, 'docs/boardwalk/logo.svg'))
	const end = await composed(
		'end',
		"body { height: 720px; display: grid; place-content: center; justify-items: center; gap: 34px } img { width: 520px } p { font: 700 40px/1 'Guide heading' }",
		`<img src="${logo}" alt=""><p>Copy a prompt and start your own board.</p>`,
		FILM,
	)
	const endPicture = await still(end, 'end')

	// Put together: window, its surroundings with the caption, the phone; then one scene fades into the next
	const phoneAround = await still(
		await composed(
			'phone',
			`html, body { background: transparent; overflow: hidden } div { position: absolute; left: ${PHONE.x}px; top: ${PHONE.y}px; width: ${PHONE.width}px; height: ${PHONE.height}px; border-radius: 26px; box-shadow: 0 0 0 9px #1d1c1a, 0 10px 40px 9px #0005 }`,
			'<div></div>',
			FILM,
		),
		'phone',
	)
	const parts: string[] = []
	for (const [i, scene] of scenes.entries()) {
		const surroundings = await around(`around-${i}`, scene.caption)
		const part = join(temp, `part-${i}.mp4`)
		const inputs = ['-f', 'concat', '-safe', '0', '-i', scene.clip.list, '-i', surroundings]
		const fit = (name: string, box: typeof WINDOW) =>
			`fps=${FPS},scale=${box.width}:${box.height}:flags=lanczos,setsar=1,pad=${FILM.width}:${FILM.height}:${box.x}:${box.y}[${name}]`
		let filter = `[0]${fit('window', WINDOW)};[window][1]overlay[scene]`
		if (scene.phone) {
			inputs.push('-f', 'concat', '-safe', '0', '-i', scene.phone.list, '-i', phoneAround)
			filter += `;[2]fps=${FPS},scale=${PHONE.width}:${PHONE.height}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=2,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(gt(hypot(max(0,24-min(X,W-1-X)),max(0,24-min(Y,H-1-Y))),24),0,255)'[screen];[3]null[body];[scene][body]overlay[both];[both][screen]overlay=${PHONE.x}:${PHONE.y}[scene2]`
		}
		await run('ffmpeg', [
			...['-v', 'error', '-y', ...inputs, '-filter_complex', filter],
			...['-map', scene.phone ? '[scene2]' : '[scene]', '-t', scene.clip.seconds.toFixed(2)],
			...['-c:v', 'libx264', '-crf', '12', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', part],
		])
		parts.push(part)
	}
	const endSeconds = 3
	const inputs = parts.flatMap((part) => ['-i', part])
	inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(endSeconds), '-i', endPicture)
	const lengths = [...scenes.map(({ clip }) => clip.seconds), endSeconds]
	const same = lengths.map(
		(_, i) => `[${i}]fps=${FPS},settb=AVTB,format=yuv420p,setsar=1,setpts=PTS-STARTPTS[s${i}]`,
	)
	let at = 0
	const fades = lengths.slice(1).map((_, i) => {
		at += lengths[i] - FADE
		return `[${i === 0 ? 's0' : `f${i - 1}`}][s${i + 1}]xfade=duration=${FADE}:offset=${(at - 0.04).toFixed(2)}[f${i}]`
	})
	const film = join(PICTURES, 'tour.mp4')
	mkdirSync(PICTURES, { recursive: true })
	await run('ffmpeg', [
		...['-v', 'error', '-y', ...inputs, '-filter_complex', [...same, ...fades].join(';')],
		...['-map', `[f${fades.length - 1}]`, '-c:v', 'libx264', '-crf', '25', '-preset', 'slow'],
		...['-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', film],
	])
	copyFileSync(film, join(ROOT, 'content-quellen/demo/tour/09-video/film.mp4'))

	// The picture that stands in for the film: the board with the notes of everyone
	const poster = join(temp, 'poster.png')
	const seconds = lengths.slice(0, 4).reduce((sum, length) => sum + length - FADE, 0) - 0.6
	await run('ffmpeg', [
		'-v',
		'error',
		'-y',
		'-ss',
		String(seconds),
		'-i',
		film,
		'-frames:v',
		'1',
		poster,
	])
	writeFileSync(join(PICTURES, 'tour.webp'), await stage.webp(readFileSync(poster), FILM.width))
	console.log(
		`tour.mp4: ${(at + endSeconds).toFixed(1)} seconds`,
		lengths.map((l) => l.toFixed(1)).join(' '),
	)
} finally {
	await stage.close()
}
