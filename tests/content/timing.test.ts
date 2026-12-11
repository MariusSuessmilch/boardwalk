/**
 * Hostile inputs that are within every size limit and used to keep the check busy for seconds (red team, 2026-11).
 * Each must finish quickly. The bound is generous (1500 ms); on the development machine every input takes well
 * under 400 ms (see the printed times). The test measures the CPU time of this process, not the time on the clock:
 * other test files run in parallel, and on a CI runner with two cores the waiting for a core alone made a 200 ms
 * check take over 2000 ms on the clock.
 */
import { describe, expect, it } from 'vitest'
import { checkCss, normaliseCss } from '../../server/content/css-check'
import { checkFragment } from '../../server/content/fragment-check'

const MAX = 512 * 1024
const BOUND_MS = 1500
const options = { file: 'x', course: 'sample' }

interface Case {
	name: string
	run: () => { findings: { rule: string }[] }
}

const fragment = (html: string) => () => checkFragment(html.slice(0, MAX), options)
const css =
	(text: string, packPrefix: string | null = null) =>
	() => ({
		findings: checkCss(text.slice(0, MAX), { file: 'x', packPrefix }),
	})

const manyAttributes = (() => {
	let attrs = ''
	for (let i = 0; attrs.length < MAX - 20; i++) attrs += ` data-a${i}="v"`
	return `<div${attrs}></div>`
})()
const nested127 = '<span>'.repeat(127) + 'x' + '</span>'.repeat(127)

const cases: Case[] = [
	// The red team's inputs.
	{ name: 'flat 47000 divs', run: fragment('<div></div>'.repeat(Math.floor(MAX / 11))) },
	{
		name: 'nested 127 deep, repeated',
		run: fragment(nested127.repeat(Math.floor(MAX / nested127.length))),
	},
	{ name: 'one div with 30000 attributes', run: fragment(manyAttributes) },
	{
		name: 'comment-dense CSS',
		run: css(('u' + '/*c*/'.repeat(3) + 'rl(a)').repeat(Math.floor(MAX / 20))),
	},
	{ name: 'CSS escapes', run: css('\\75 '.repeat(Math.floor(MAX / 4))) },
	{
		name: 'many url() in CSS',
		run: css(
			'a{background:url(/board-content/sample/x.png)}'.repeat(Math.floor(MAX / 46)),
			'/board-content/sample/',
		),
	},
	{ name: 'CSS with 29000 findings', run: css('a{x:expression(1)}'.repeat(Math.floor(MAX / 18))) },
	{ name: 'many comments in a fragment', run: fragment('<!--x-->'.repeat(Math.floor(MAX / 8))) },
	{
		name: 'comment-dense CSS in a style element',
		run: fragment(
			`<style>${('u' + '/*c*/'.repeat(3) + 'rl(a)').repeat(Math.floor((MAX - 20) / 20))}</style>`,
		),
	},
	{
		name: 'many findings in a style attribute',
		run: fragment(`<div style="${'x:expression(1);'.repeat(Math.floor((MAX - 40) / 16))}"></div>`),
	},
	// The same shapes just inside the limits, so they get past the early rejection and the whole check runs.
	{ name: 'flat 20000 divs (the element limit)', run: fragment('<div></div>'.repeat(20_000)) },
	{
		name: '700 tags with 64 attributes each (the attribute limit)',
		run: fragment(
			`<i${Array.from({ length: 64 }, (_, i) => ` data-a${i}="v"`).join('')}></i>`.repeat(700),
		),
	},
	{
		name: 'nested 127 deep, 150 times',
		run: fragment(nested127.repeat(150)),
	},
	// Inputs of our own, aimed at other places that could scan from the start again.
	{ name: 'attr( without a closing parenthesis, 100000 times', run: css('attr('.repeat(100_000)) },
	{ name: ':host chain without a block, 90000 selectors', run: css(':host,'.repeat(90_000)) },
	{
		name: '15000 elements with a style attribute',
		run: fragment('<i style="color:red;margin:0"></i>'.repeat(15_000)),
	},
	{ name: 'unterminated quote in a tag, 40000 tags', run: fragment('<a b="'.repeat(40_000)) },
	{ name: '250000 less-than signs', run: fragment('<'.repeat(250_000)) },
	{
		name: '30000 start tags with duplicate attributes',
		run: fragment('<a b b b b b b>'.repeat(30_000)),
	},
]

describe('hostile input within the limits is checked quickly', () => {
	for (const { name, run } of cases) {
		it(`${name}`, () => {
			const start = process.cpuUsage()
			const result = run()
			const used = process.cpuUsage(start)
			const ms = (used.user + used.system) / 1000
			console.log(`timing: ${name}: ${ms.toFixed(0)} ms CPU, ${result.findings.length} findings`)
			expect(ms).toBeLessThan(BOUND_MS)
		})
	}

	it('normaliseCss is linear: ten times the input takes about ten times as long, not a hundred', () => {
		const piece = 'u/*c*/rl(a)\\75 rl '
		const time = (n: number) => {
			const text = piece.repeat(n)
			const start = performance.now()
			normaliseCss(text)
			return performance.now() - start
		}
		time(2000)
		const small = Math.max(time(10_000), 1)
		const large = time(100_000)
		expect(large / small).toBeLessThan(40)
	})

	it('line numbers do not slow down with many findings', () => {
		const text = 'a{x:expression(1)}\n'.repeat(20_000)
		const start = performance.now()
		const findings = checkCss(text, { file: 'x', packPrefix: null })
		expect(performance.now() - start).toBeLessThan(BOUND_MS)
		expect(findings.length).toBe(101)
		expect(findings[99].line).toBe(100)
	})
})
