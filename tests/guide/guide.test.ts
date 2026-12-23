import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { blocks, guideFiles, readPages, SITE, SOURCE } from '../../scripts/guide/build'

const ROOT = resolve(import.meta.dirname, '../..')
const { pages } = readPages()
const files = guideFiles()

/** Every address in `html` that is not a page on the internet. */
const localAddresses = (html: string) =>
	[...html.matchAll(/(?:href|src|srcset|poster)="([^"]+)"/g)]
		.map(([, address]) => address)
		.filter((address) => !/^https?:/.test(address))

const promptsOf = (markdown: string) =>
	[...markdown.matchAll(/```text\n([\s\S]*?)\n```/g)].map(([, text]) => text)

describe('picture guide', () => {
	it('is built from its current source (npm run guide)', () => {
		for (const [path, content] of files) {
			expect(existsSync(join(ROOT, path)), path).toBe(true)
			expect(readFileSync(join(ROOT, path), 'utf8') === content, `${path} is out of date`).toBe(
				true,
			)
		}
	})

	it('lists every page of docs/guide', () => {
		const written = readdirSync(SOURCE).filter((name) => /\.md$/.test(name) && name !== 'README.md')
		expect(pages.map((page) => `${page.file}.md`).sort()).toEqual(written.sort())
	})

	it('has every picture, film and page it refers to', () => {
		for (const [path, content] of files) {
			const folder = path.startsWith('public/') ? SITE : SOURCE
			for (const address of localAddresses(content)) {
				if (address.startsWith('#')) {
					expect(content, `${path} refers to ${address}`).toContain(`id="${address.slice(1)}"`)
					continue
				}
				const [file, id] = address.split('#')
				expect(existsSync(resolve(folder, file)), `${path} refers to ${address}`).toBe(true)
				if (id)
					expect(files.get(`public/guide/${file}`), `${path} refers to ${address}`).toContain(
						`id="${id}"`,
					)
			}
		}
	})

	it('has a form on the overview that makes the first prompt of build.md', () => {
		const overview = files.get('public/guide/index.html') ?? ''
		const marks = [...overview.matchAll(/data-from="([^"]+)">([^<]+)</g)]
		expect(marks.length).toBe(3)
		for (const [, id, example] of marks)
			expect(overview).toContain(
				`<textarea id="${id}" rows="1" autocomplete="off">${example}</textarea>`,
			)
		const words = (text: string) =>
			text
				.replace(/<[^>]+>|[[\].]/g, '')
				.split(/\s+/)
				.join(' ')
		const [first] = promptsOf(readFileSync(join(SOURCE, 'build.md'), 'utf8'))
		expect(words(overview)).toContain(words(first))
	})

	it('README.md: same first prompts as the guide, links and pictures exist', () => {
		const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
		const oneLine = (text: string) => text.split(/\s+/).join(' ')
		const prompts = promptsOf(readme)
		for (const name of ['start', 'build'])
			expect(prompts.map(oneLine)).toContain(
				oneLine(promptsOf(readFileSync(join(SOURCE, `${name}.md`), 'utf8'))[0]),
			)
		// GitHub does not wrap a code block: a longer line is cut off on a laptop
		for (const line of prompts.flatMap((prompt) => prompt.split('\n')))
			expect(line.length, line).toBeLessThanOrEqual(90)
		const website = 'https://mariussuessmilch.github.io/boardwalk/'
		const links = [...readme.matchAll(/\]\(([^)\s]+)\)|href="([^"]+)"/g)].map(([, a, b]) => a ?? b)
		for (const link of [...localAddresses(readme), ...links]) {
			const [address, id] = link.replace(website, 'public/').split('#')
			if (/^https?:/.test(address) || !address) continue
			expect(existsSync(join(ROOT, address)), `README.md refers to ${link}`).toBe(true)
			if (id) expect(files.get(address), `README.md refers to ${link}`).toContain(`id="${id}"`)
		}
	})

	it('uses every picture that is in the folder', () => {
		const all = [...files.values()].join('\n')
		for (const name of readdirSync(join(SITE, 'pictures')))
			expect(all.includes(`pictures/${name}`), `${name} is not used`).toBe(true)
	})

	it.each(pages.map((page) => [page.file, page.markdown] as const))(
		'%s: has a prompt, in words that need no knowledge of the project',
		(file, markdown) => {
			const prompts = promptsOf(markdown)
			expect(prompts.length).toBeGreaterThan(0)
			for (const prompt of prompts) {
				// The reader replaces what is in brackets; the rest must be true for everyone
				const fixed = prompt.replace(/\[[^\]]+\]/g, '')
				expect(fixed).not.toMatch(
					/npm |git |\.html|\.json|\.ts\b|\.css|data-|content-quellen|folie/,
				)
				expect((prompt.match(/\[/g) ?? []).length).toBe((prompt.match(/\]/g) ?? []).length)
			}
			expect(() => blocks(markdown, file)).not.toThrow()
		},
	)
})
