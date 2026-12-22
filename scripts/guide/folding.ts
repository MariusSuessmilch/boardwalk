/**
 * The stretch and fold of the example course: the drawing on the recipe slide and the film on the video slide.
 *
 *   npm run guide:folding      → docs/guide/example/content-quellen/sourdough/workshop/{06-recipe/folie.html,07-video/folding.mp4}
 *
 * It needs a browser and ffmpeg. Take the pictures and the film of the guide again afterwards.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { startBrowser } from '../board-content/render'
import { ACCENT, afterFolds, fold, INK, path, RADIUS, rotate, type Layer } from './dough'
import { COURSE, EXAMPLE, ROOT } from './stage'

const run = promisify(execFile)
const WORKSHOP = join(EXAMPLE, 'content-quellen', COURSE, 'workshop')
const BOWL = 94

/** Bowl from above: the rim and, in the accent colour, a mark that shows how far it has turned. */
const bowl = (degrees: number, line: number) =>
	`<circle r="${BOWL}" fill="#fff" stroke="${INK}" stroke-width="${line}"/><g transform="rotate(${degrees})"><path d="M0 ${-BOWL}v7" stroke="${ACCENT}" stroke-width="7"/></g>`

const arrow = (from: number, to: number, line: number) => {
	const head = to > from ? -9 : 9
	return `<path d="M0 ${from}V${to}M-9 ${to + head}L0 ${to}L9 ${to + head}" fill="none" stroke="${ACCENT}" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round"/>`
}

/** The recipe slide: the same bowl after each of the four folds. */
function drawing(): string {
	const steps = [0, 1, 2, 3].map((n) => {
		const { rest, flap } = fold(afterFolds(n), -1)
		// Drawn from where the person stands: the bowl has not turned, the folded side has
		const lying = rotate([...rest, ...flap], n * 90)
		const mark = `<g transform="rotate(${n * 90})">${arrow(-RADIUS + 4, -8, 5)}</g>`
		const [x, y] = [(n % 2) * 300 + 110, Math.floor(n / 2) * 250 + 110]
		return `<g transform="translate(${x} ${y})"><circle r="${BOWL}" fill="#fff" stroke="${INK}" stroke-width="3"/>${path(lying)}${mark}<text x="112" y="-66">${n + 1}</text></g>`
	})
	return `<svg viewBox="0 0 560 480" role="img" aria-label="Four bowls from above. In each one the next side of the dough is folded over the middle.">${steps.join('')}</svg>`
}

const FPS = 25
/** Length of one fold and of the whole film; the rest after the last fold makes up the difference. */
const FOLD_SECONDS = 2.35
const SECONDS = 12
/**
 * The picture on the slide is taken from the middle of the film. The first fold starts so that the third side is on its
 * way over at that moment.
 */
const START = SECONDS / 2 - 2 * FOLD_SECONDS - 1.24
const ease = (t: number) => {
	const x = Math.min(1, Math.max(0, t))
	return x * x * (3 - 2 * x)
}
const between = (t: number, from: number, to: number) => ease((t - from) / (to - from))

const SHADOW =
	'<filter id="lifted" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1.2" stdDeviation="1.6" flood-color="#4a3413" flood-opacity="0.38"/></filter>'
const STEPS = [
	'Pull one side up',
	'Fold it over the middle',
	'Turn the bowl',
	'Rest for 30 minutes',
]

/** One picture of the film; `time` in seconds. The text stands at the left, the play button of the board in the middle. */
function picture(time: number): string {
	const running = Math.max(0, time - START)
	const n = Math.min(3, Math.floor(running / FOLD_SECONDS))
	const t = running - n * FOLD_SECONDS
	const pulled = between(t, 0.15, 0.75)
	const over = between(t, 0.75, 1.45)
	const turned = between(t, 1.7, 2.3)
	const { rest, flap } = fold(afterFolds(n), 1 - 2 * over, 1 + 0.42 * pulled * (1 - over * 0.7))
	const layers: Layer[] = rotate([...rest, ...flap], turned * 90)
	const step = t < 0.75 ? 0 : t < 1.6 ? 1 : t < FOLD_SECONDS ? 2 : 3
	const list = STEPS.map(
		(text, i) =>
			`<text x="72" y="${356 + i * 52}" font-size="31" font-weight="${i === step ? 700 : 400}" fill="${i === step ? INK : '#6b675f'}">${text}</text>`,
	).join('')
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><defs>${SHADOW}</defs><rect width="1280" height="720" fill="#f2f2f0"/><text x="66" y="256" font-size="168" font-weight="700" fill="${ACCENT}">${n + 1}<tspan font-size="40" font-weight="400" fill="#625f58" dx="20">of 4</tspan></text>${list}<g transform="translate(985 360) scale(2.75)">${bowl((n + turned) * 90, 2)}${path(layers, 1.1, ' filter="url(#lifted)"')}${step === 0 && pulled > 0 ? `<g opacity="${pulled}">${arrow(-44, -84, 4)}</g>` : ''}</g></svg>`
}

const slide = join(WORKSHOP, '06-recipe/folie.html')
const html = readFileSync(slide, 'utf8')
const old = html.match(/<svg viewBox="0 0 560 480"[^]*?<\/svg>/)?.[0]
if (!old) throw new Error(`${slide} has no drawing of the folds`)
writeFileSync(slide, html.replace(old, drawing()))

const temp = mkdtempSync(join(tmpdir(), 'boardwalk-folding-'))
const browser = await startBrowser()
try {
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
	const fonts = [400, 700].map(
		(weight) =>
			`@font-face { font-family: Slides; font-weight: ${weight}; src: url(${pathToFileURL(join(ROOT, `public/fonts-ofl/work-sans/work-sans-${weight}-normal.woff2`))}) }`,
	)
	const file = join(temp, 'film.html')
	writeFileSync(
		file,
		`<!doctype html><meta charset="utf-8"><style>${fonts.join('')} body { margin: 0; font-family: Slides } svg { display: block }</style><b>4</b><p>4</p>`,
	)
	await page.goto(pathToFileURL(file).href)
	await page.evaluate(() => document.fonts.ready)
	const count = SECONDS * FPS
	for (let i = 0; i < count; i++) {
		await page.evaluate(
			(svg) => {
				document.body.innerHTML = svg
			},
			picture(i / FPS),
		)
		await page.screenshot({ path: join(temp, `${String(i).padStart(4, '0')}.png`) })
	}
	await run('ffmpeg', [
		...['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(temp, '%04d.png')],
		...['-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-pix_fmt', 'yuv420p'],
		...['-movflags', '+faststart', '-an', join(WORKSHOP, '07-video/folding.mp4')],
	])
	console.log(`folding.mp4: ${count / FPS} seconds`)
} finally {
	await browser.close()
	rmSync(temp, { recursive: true, force: true })
}
