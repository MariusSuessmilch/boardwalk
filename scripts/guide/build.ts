/**
 * The picture guide: turns docs/guide/ into a small website.
 *
 *   npm run guide            writes public/guide/ (website) and docs/guide/README.md (overview for GitHub)
 *
 * Source: docs/guide/contents.json (rows and cards) and one Markdown file per page. Each page starts with `# title`, a
 * short explanation and a picture; a `text` code block is a prompt. A part of a prompt in [brackets] is an example that
 * the reader replaces: the website makes a field of it. The form on the overview is the first prompt of build.md. The pictures are in public/guide/pictures/ and come from
 * scripts/guide/pictures.ts.
 *
 * The board serves the website under /guide/index.html without signing in (`npm start`, nginx and the dev server all
 * serve public/), and .github/workflows/guide.yml can publish it. tests/guide/guide.test.ts fails when the
 * written files are older than their source. The Markdown is limited to what the pages use (see `blocks`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

/** Width and height of a WebP picture, so that the page keeps its place free while it loads. */
function size(src: string): string {
	const bytes = readFileSync(join(SITE, src))
	if (bytes.toString('latin1', 12, 16) !== 'VP8X')
		throw new Error(`${src}: not a WebP file with a size`)
	return `width="${bytes.readUIntLE(24, 3) + 1}" height="${bytes.readUIntLE(27, 3) + 1}"`
}

/** A picture; when there is a part of it for phones (`SMALL` in pictures.ts), narrow windows get that. */
function image(src: string, alt: string, loading = 'eager'): string {
	const img = `<img src="${src}" alt="${escape(alt)}" ${size(src)} loading="${loading}"${src.endsWith('-phone.webp') ? ' class="phone"' : ''}>`
	const small = src.replace(/\.webp$/, '-small.webp')
	if (!existsSync(join(SITE, small))) return img
	return `<picture><source media="(max-width: 600px)" srcset="${small}" ${size(small)}>${img}</picture>`
}

/** Inline Markdown: bold, code, links. What reads as one word stays on one line: “Course boards …”, Ctrl Z, Wi-Fi. */
function inline(text: string): string {
	return escape(text)
		.replace(/ …/g, '&nbsp;…')
		.replace(/\b(Ctrl|Cmd) (?=\w\b)/g, '$1&nbsp;')
		.replace(/Wi-Fi/g, '<span class="word">Wi-Fi</span>')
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

/**
 * Block Markdown: headings, paragraphs, pictures, lists, tables, `text` code blocks and films (a link to an .mp4 file on
 * a line of its own, with a picture of the same name). Anything else is an error.
 */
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
		const film = /^\[([^\]]+)\]\(([^)]+)\.mp4\)$/.exec(line)
		if (!line.trim()) i++
		else if (line.startsWith('```')) {
			if (line !== '```text')
				throw new Error(`${file}: a code block must be marked as text: ${line}`)
			i++
			html.push(prompt(take((text) => text !== '```').join('\n')))
			i++
		} else if (/^#{1,2} /.test(line)) {
			const level = line.startsWith('## ') ? 2 : 1
			const text = line.slice(level + 1)
			const id = level === 2 ? ` id="${text.toLowerCase().replace(/[^a-z0-9]+/g, '-')}"` : ''
			html.push(`<h${level}${id}>${inline(text)}</h${level}>`)
			i++
		} else if (picture) {
			html.push(
				`<figure>${image(address(picture[2]), picture[1], html.length < 4 ? 'eager' : 'lazy')}<figcaption>${inline(picture[1])}.</figcaption></figure>`,
			)
			i++
		} else if (film) {
			const poster = `${address(film[2])}.webp`
			html.push(
				`<figure><video src="${address(`${film[2]}.mp4`)}" poster="${poster}" ${size(poster)} aria-label="${escape(film[1])}" controls playsinline preload="none"></video><figcaption>${inline(film[1])}.</figcaption></figure>`,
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

const GITHUB = 'https://github.com/MariusSuessmilch/boardwalk'

const header = (contents: string) => `<header class="top">
<a class="logo" href="index.html"><img src="logo.svg" alt="Boardwalk" width="181" height="27"></a>
<nav aria-label="Guide"><a href="${contents}">Contents</a><a href="${GITHUB}" target="_blank" rel="noopener noreferrer">GitHub</a></nav>
</header>`

const footer = `<footer>
<p>Boardwalk is free software under the AGPL-3.0. <a href="${GITHUB}" target="_blank" rel="noopener noreferrer">Project on GitHub</a></p>
</footer>`

/**
 * The form of the overview, made from the first prompt of build.md: each line `Label: [example]` becomes a field, and
 * guide.js writes what is typed there into the text below.
 */
function worksheet(pages: Page[]): string {
	const markdown = pages.find((page) => page.file === 'build')?.markdown ?? ''
	const text = /```text\n([^]*?)\n```/.exec(markdown)?.[1] ?? ''
	const fields = [...text.matchAll(/^(.+): \[(.+)\]$/gm)].map(([, label, example], i) => ({
		id: `field-${i + 1}`,
		label,
		example,
	}))
	if (!fields.length)
		throw new Error('build.md: the first prompt has no lines like “Topic: [example]”')
	let i = 0
	const sentence = escape(text.replace(/\]\n/g, ']. ').replace(/\n+/g, ' ')).replace(
		/\[([^\]]+)\]/g,
		(_all, example: string) =>
			i < fields.length ? `<mark data-from="${fields[i++].id}">${example}</mark>` : example,
	)
	return `<form class="worksheet" aria-labelledby="describe">
<h2 id="describe">Describe your workshop</h2>
${fields
	.map(
		({ id, label, example }) =>
			`<label for="${id}"><span>${escape(label)}</span><textarea id="${id}" rows="1" autocomplete="off">${escape(example)}</textarea></label>`,
	)
	.join('\n')}
<div class="worksheet__result">
<h2>Give this to your agent</h2>
<p>${sentence}</p>
<button type="button" class="button" data-copy>Copy the prompt</button>
</div>
</form>`
}

function overview({ contents, pages }: ReturnType<typeof readPages>): string {
	const number = (page: Page) => pages.indexOf(page) + 1
	const rows = contents.rows.map(({ name }) => {
		const own = pages.filter((page) => page.row === name)
		return `<section>
<h3>${escape(name)}</h3>
<ol start="${number(own[0])}">
${own
	.map(
		(page) =>
			`<li><a href="${page.file}.html"><span>${escape(page.title)}</span><b>${number(page)}</b></a></li>`,
	)
	.join('\n')}
</ol>
</section>`
	})
	return html(
		contents.title,
		'Boardwalk is a free whiteboard for workshops. An AI agent such as Claude Code builds the board from your description.',
		`${header('#contents')}
<main>
<div class="opening">
<div class="opening__text">
<h1>Boardwalk is a free whiteboard for workshops</h1>
<p>You describe your workshop to an AI agent such as Claude Code, and the agent builds the board. Boardwalk is optimised for this: it brings the instructions an agent needs and checks every slide the agent builds.</p>
<p>In the browser it uses 5 to 10 times less memory than Miro (<a href="#memory">how we measured</a>).</p>
<p><a href="build.html#watch-how-it-goes">Watch how a board is built and used</a> (35 seconds).</p>
<p class="opening__first">Boardwalk is not on your computer yet? <a href="start.html">Start&nbsp;Boardwalk</a> first.</p>
</div>
${worksheet(pages)}
</div>
<section class="band" aria-label="A slide on the board and on a phone">
<figure><a href="build.html">${image('pictures/start.webp', 'The first slide of a baking course on the board: a photo of a loaf, the title and the plan for two hours')}</a><figcaption>The first slide of a workshop on the board.</figcaption></figure>
<figure class="band__phone"><a href="invite.html">${image('pictures/start-phone.webp', 'The same slide on a phone')}</a><figcaption>The same slide on a phone.</figcaption></figure>
</section>
<section class="contents" id="contents">
<h2>Contents</h2>
<p>Each page shows one thing you can build, with a prompt to copy.</p>
<div class="contents__columns">
${rows.join('\n')}
<section id="memory">
<h3>Memory in the browser</h3>
<p>Boardwalk 80 to 220 MB, Miro 1,110 to 1,360 MB. Measured on 22 December 2026 in Chrome on a Mac, with the same course of about 100 slides.</p>
</section>
</div>
</section>
</main>
${footer}`,
	)
}

/** A page: title, explanation and picture at the top, then one section per heading with the heading at its side. */
function single(pages: Page[], i: number): string {
	const page = pages[i]
	const [opening, ...sections] = blocks(page.markdown, `${page.file}.md`).split(/\n(?=<h2)/)
	const [figure] = /<figure>[^]*?<\/figure>/.exec(opening) ?? ['']
	const step = (to: Page | undefined, side: 'left' | 'right') =>
		to
			? `<a href="${to.file}.html" data-key="${side}"><span>${side === 'left' ? 'Back' : 'Next'}</span><b>${pages.indexOf(to) + 1}. ${escape(to.title)}</b></a>`
			: `<a href="index.html#contents"><span>All pages</span><b>Contents</b></a>`
	return html(
		`${page.title} · Boardwalk guide`,
		page.card,
		`${header('index.html#contents')}
<main>
<div class="opening opening--page">
<div class="opening__text">
${opening.replace(figure, '').trim()}
</div>
${figure}
</div>
${sections
	.map((section) => {
		const end = section.indexOf('</h2>') + 5
		return `<section class="part">
${section.slice(0, end)}
<div>${section.slice(end)}
</div>
</section>`
	})
	.join('\n')}
</main>
<nav class="steps" aria-label="Pages">
${step(pages[i - 1], 'left')}
${step(pages[i + 1], 'right')}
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
