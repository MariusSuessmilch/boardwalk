/**
 * The picture guide: turns docs/guide/ into a small website.
 *
 *   npm run guide            writes public/guide/ (website) and docs/guide/README.md (overview for GitHub)
 *
 * Source: docs/guide/contents.json (rows and cards) and one Markdown file per page. Each page starts with `# title`, a
 * short explanation and a picture; a `text` code block is a prompt. A part of a prompt in [brackets] is an example that
 * the reader replaces: the website makes a field of it. The pictures are in public/guide/pictures/ and come from
 * scripts/guide/pictures.ts.
 *
 * The board serves the website under /guide/index.html without signing in (`npm start`, nginx and the dev server all
 * serve public/), and .github/workflows/guide.yml can publish it. tests/guide/guide.test.ts fails when the
 * written files are older than their source. The Markdown is limited to what the pages use (see `blocks`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../..')
export const SOURCE = join(ROOT, 'docs/guide')
export const SITE = join(ROOT, 'public/guide')
const PICTURES = '../../public/guide/pictures/'

interface Card {
	file: string
	card: string
}
interface Contents {
	title: string
	rows: { name: string; pages: Card[] }[]
}
export interface Page extends Card {
	title: string
	row: string
	markdown: string
	picture: { src: string; alt: string }
}

const escape = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Address of a link or picture on the website: other pages end in .html, pictures are next to the pages. */
const address = (url: string) =>
	url.startsWith(PICTURES)
		? `pictures/${url.slice(PICTURES.length)}`
		: /^[\w-]+\.md$/.test(url)
			? url.replace(/\.md$/, '.html')
			: url

/** Inline Markdown: bold, code, links. */
function inline(text: string): string {
	return escape(text)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
		.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_all, label: string, url: string) =>
			/^https?:/.test(url)
				? `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
				: `<a href="${address(url)}">${label}</a>`,
		)
}

/** A prompt: the parts in brackets become fields, the copy button takes the text as it stands. */
function prompt(text: string): string {
	const body = escape(text).replace(/\[([^\]]+)\]/g, '<span class="blank">$1</span>')
	return `<div class="prompt">
<div class="prompt__text">${body}</div>
<button type="button" class="button" data-copy>Copy the prompt</button>
</div>`
}

const row = (line: string) =>
	line
		.replace(/^\||\|$/g, '')
		.split('|')
		.map((cell) => inline(cell.trim()))

function table(lines: string[]): string {
	const [head, , ...body] = lines
	return `<div class="table"><table>
<thead><tr>${row(head)
		.map((cell) => `<th>${cell}</th>`)
		.join('')}</tr></thead>
<tbody>
${body
	.map(
		(line) =>
			`<tr>${row(line)
				.map((cell) => `<td>${cell}</td>`)
				.join('')}</tr>`,
	)
	.join('\n')}
</tbody>
</table></div>`
}

function list(lines: string[], ordered: boolean): string {
	const items = lines.map((line) => line.replace(/^(?:- |\d+\. )/, ''))
	// A list of quotes is a list of things to say: each one can be copied
	const say = items.every((item) => /^“[^”]+”$/.test(item) || /^“.*”$/.test(item))
	if (say) {
		return `<ul class="say">
${items.map((item) => `<li><button type="button" data-say>${inline(item.slice(1, -1))}</button></li>`).join('\n')}
</ul>`
	}
	const tag = ordered ? 'ol' : 'ul'
	return `<${tag}>\n${items.map((item) => `<li>${inline(item)}</li>`).join('\n')}\n</${tag}>`
}

/** Block Markdown: headings, paragraphs, pictures, lists, tables and `text` code blocks. Anything else is an error. */
export function blocks(markdown: string, file: string): string {
	const html: string[] = []
	const lines = markdown.split('\n')
	for (let i = 0; i < lines.length;) {
		const line = lines[i]
		const take = (test: (text: string) => boolean) => {
			const from = i
			while (i < lines.length && test(lines[i])) i++
			return lines.slice(from, i)
		}
		const picture = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line)
		if (!line.trim()) i++
		else if (line.startsWith('```')) {
			if (line !== '```text')
				throw new Error(`${file}: a code block must be marked as text: ${line}`)
			i++
			html.push(prompt(take((text) => text !== '```').join('\n')))
			i++
		} else if (/^#{1,2} /.test(line)) {
			const level = line.startsWith('## ') ? 2 : 1
			html.push(`<h${level}>${inline(line.slice(level + 1))}</h${level}>`)
			i++
		} else if (picture) {
			html.push(
				`<figure><img src="${address(picture[2])}" alt="${escape(picture[1])}" loading="${html.length < 4 ? 'eager' : 'lazy'}"><figcaption>${inline(picture[1])}.</figcaption></figure>`,
			)
			i++
		} else if (line.startsWith('|')) html.push(table(take((text) => text.startsWith('|'))))
		else if (line.startsWith('- '))
			html.push(
				list(
					take((text) => text.startsWith('- ')),
					false,
				),
			)
		else if (/^\d+\. /.test(line))
			html.push(
				list(
					take((text) => /^\d+\. /.test(text)),
					true,
				),
			)
		else if (/^[#>*]|^\s/.test(line))
			throw new Error(`${file}: the guide does not know this: ${line}`)
		else html.push(`<p>${inline(take((text) => /^[^\s#|!`-]/.test(text)).join(' '))}</p>`)
	}
	return html.join('\n')
}

export function readPages(): { contents: Contents; pages: Page[] } {
	const contents = JSON.parse(readFileSync(join(SOURCE, 'contents.json'), 'utf8')) as Contents
	const pages = contents.rows.flatMap(({ name, pages }) =>
		pages.map((card): Page => {
			const file = `${card.file}.md`
			const markdown = readFileSync(join(SOURCE, file), 'utf8')
			const title = /^# (.+)$/m.exec(markdown)?.[1]
			const picture = /^!\[([^\]]*)\]\(([^)]+)\)$/m.exec(markdown)
			if (!title || !picture) throw new Error(`${file}: needs a title (#) and a picture`)
			return {
				...card,
				title,
				row: name,
				markdown,
				picture: { alt: picture[1], src: address(picture[2]) },
			}
		}),
	)
	return { contents, pages }
}

const html = (title: string, description: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="guide.css">
<script src="guide.js" defer></script>
</head>
<body>
${body}
</body>
</html>
`

const card = (page: Page, number: number) => `<li>
<a class="slide" href="${page.file}.html">
<img src="${page.picture.src}" alt="" loading="${number <= 4 ? 'eager' : 'lazy'}">
<span class="slide__title">${escape(page.title)}</span>
<span class="slide__text">${escape(page.card)}</span>
</a>
</li>`

function overview({ contents, pages }: ReturnType<typeof readPages>): string {
	const rows = contents.rows
		.map(
			({ name }) => `<section class="row">
<h2>${escape(name)}</h2>
<ul class="slides">
${pages
	.map((page, i) => (page.row === name ? card(page, i + 1) : ''))
	.filter(Boolean)
	.join('\n')}
</ul>
</section>`,
		)
		.join('\n')
	return html(
		contents.title,
		'Boardwalk is a free whiteboard for workshops. An AI agent such as Claude Code builds the board from your description.',
		`<header class="intro">
<div class="intro__text">
<img class="logo" src="logo.svg" alt="Boardwalk" width="220" height="40">
<h1>Boardwalk is a free whiteboard for workshops</h1>
<p>You describe your workshop to an AI agent such as Claude Code, and the agent builds the board. Boardwalk is optimised for this: it brings the instructions an agent needs and checks every slide the agent builds.</p>
<p>In the browser it uses 5 to 10 times less memory than Miro (<a href="#memory">how we measured</a>).</p>
<p class="intro__actions"><a class="button" href="start.html">Start Boardwalk</a><a class="button button--quiet" href="build.html">Build a board with one prompt</a></p>
</div>
<video class="intro__film" src="pictures/tour.mp4" poster="pictures/tour.webp" controls playsinline preload="none"></video>
</header>
<main>
<p class="lead">Each page shows one thing you can build, with a prompt to copy.</p>
${rows}
<p class="measured" id="memory">Memory measured on 22 December 2026 in Chrome on a Mac, with the same course of about 100 slides: Boardwalk 80 to 220 MB, Miro 1,110 to 1,360 MB.</p>
</main>
${footer}`,
	)
}

const footer = `<footer>
<p>Boardwalk is free software under the AGPL-3.0. <a href="https://github.com/MariusSuessmilch/boardwalk" target="_blank" rel="noopener noreferrer">Project on GitHub</a></p>
</footer>`

function single(pages: Page[], i: number): string {
	const page = pages[i]
	const step = (to: Page | undefined, arrow: string, label: string) =>
		to
			? `<a href="${to.file}.html" data-key="${label}" aria-label="${label === 'left' ? 'Back' : 'Next'}: ${escape(to.title)}" title="${escape(to.title)}">${arrow}</a>`
			: `<span aria-hidden="true">${arrow}</span>`
	return html(
		`${page.title} · Boardwalk guide`,
		page.card,
		`<header class="bar">
<a class="bar__home" href="index.html"><img src="icon.svg" alt="" width="28" height="28"> Boardwalk guide</a>
<span class="bar__row">${escape(page.row)}</span>
</header>
<main class="page">
${blocks(page.markdown, `${page.file}.md`)}
</main>
<nav class="steps" aria-label="Pages">
${step(pages[i - 1], '‹', 'left')}
<a class="steps__all" href="index.html">${i + 1} / ${pages.length}<span> · ${escape(page.title)}</span></a>
${step(pages[i + 1], '›', 'right')}
</nav>
${footer}`,
	)
}

/** docs/guide/README.md: the overview on GitHub, with the pictures as links to the pages. */
function readme({ contents, pages }: ReturnType<typeof readPages>): string {
	const cell = (page: Page) =>
		`<td width="33%" valign="top"><a href="${page.file}.md"><img src="../../public/guide/${page.picture.src}" alt="${escape(page.picture.alt)}"></a><br><a href="${page.file}.md"><b>${escape(page.title)}</b></a><br>${escape(page.card)}</td>`
	const grids = contents.rows.map(({ name }) => {
		const cells = pages.filter((page) => page.row === name).map(cell)
		const lines: string[] = []
		for (let i = 0; i < cells.length; i += 3)
			lines.push(`<tr>\n${cells.slice(i, i + 3).join('\n')}\n</tr>`)
		return `## ${name}\n\n<table>\n${lines.join('\n')}\n</table>`
	})
	return `<!-- Written by scripts/guide/build.ts (npm run guide). Change contents.json and the pages instead. -->

# Boardwalk guide

Each page shows one thing you can do with a Boardwalk board, with a picture and a prompt for your coding agent. Copy the prompt, replace the parts in brackets and send it to the agent. While your board is running, the same guide is in its menu under **Ideas and prompts**, with fields to fill in.

${grids.join('\n\n')}
`
}

/** Every file the guide consists of, by path relative to the repository. */
export function guideFiles(): Map<string, string> {
	const all = readPages()
	const files = new Map<string, string>()
	files.set('docs/guide/README.md', readme(all))
	files.set('public/guide/index.html', overview(all))
	all.pages.forEach((page, i) => files.set(`public/guide/${page.file}.html`, single(all.pages, i)))
	return files
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const files = guideFiles()
	for (const [path, content] of files) {
		mkdirSync(dirname(join(ROOT, path)), { recursive: true })
		writeFileSync(join(ROOT, path), content)
	}
	console.log(`${files.size} files written: public/guide/ and docs/guide/README.md`)
}
