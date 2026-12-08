// @vitest-environment jsdom
import { generateJSON } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { richTextExtensions } from './extensions'
import { richTextToHtml } from './html'

const doc = (...content: object[]) => ({ type: 'doc', content })
const text = (t: string, marks?: object[]) => ({
	type: 'text',
	text: t,
	...(marks ? { marks } : {}),
})

describe('richTextToHtml', () => {
	it('rendert Absätze und Standard-Marks', () => {
		const html = richTextToHtml(
			doc(
				{ type: 'paragraph', content: [text('Hallo '), text('fett', [{ type: 'bold' }])] },
				{ type: 'paragraph', content: [text('markiert', [{ type: 'highlight' }])] },
			),
		)
		expect(html).toBe('<p>Hallo <strong>fett</strong></p><p><mark>markiert</mark></p>')
	})

	it('rendert die eigenen Marks (Textfarbe, Hintergrund, Schriftgröße) als Inline-Stil', () => {
		const html = richTextToHtml(
			doc({
				type: 'paragraph',
				content: [
					text('a', [{ type: 'textColor', attrs: { color: '#db73a6' } }]),
					text('b', [{ type: 'backgroundColor', attrs: { color: '#87cdcb' } }]),
					text('c', [{ type: 'fontSize', attrs: { size: '32px' } }]),
				],
			}),
		)
		// jsdom schreibt Farben als rgb(), der Browser behält die Hex-Schreibweise.
		expect(html).toMatch(/<span style="color: (#db73a6|rgb\(219, 115, 166\));?">a<\/span>/)
		expect(html).toMatch(
			/<span style="background-color: (#87cdcb|rgb\(135, 205, 203\));?">b<\/span>/,
		)
		expect(html).toMatch(/<span style="font-size: 32px;?">c<\/span>/)
	})

	it('übernimmt gültige Farben (Hex, rgb/rgba, Namen) und px-Größen unverändert', () => {
		for (const color of ['#db73a6', '#FFF', 'rgb(219, 115, 166)', 'rgba(0,0,0,0.5)', 'red']) {
			const html = richTextToHtml(
				doc({
					type: 'paragraph',
					content: [
						text('a', [{ type: 'textColor', attrs: { color } }]),
						text('b', [{ type: 'backgroundColor', attrs: { color } }]),
					],
				}),
			)
			expect(html, color).toMatch(/<span style="color: [^"]+">a<\/span>/)
			expect(html, color).toMatch(/<span style="background-color: [^"]+">b<\/span>/)
		}
		for (const size of ['24px', '13.5px']) {
			const html = richTextToHtml(
				doc({ type: 'paragraph', content: [text('c', [{ type: 'fontSize', attrs: { size } }])] }),
			)
			expect(html).toBe(`<p><span style="font-size: ${size};">c</span></p>`)
		}
	})

	it('verwirft beliebigen CSS-Text in Farbe und Schriftgröße (kein Stil, kein Request)', () => {
		const colors = [
			'red; position: fixed; inset: 0',
			'red;background-image:url(/auth/invite?token=angreifer)',
			'url(/auth/invite?token=angreifer)',
			'expression(alert(1))',
			'var(--x)',
			'#12345',
			'rgb(1,2,3);x:y',
			'rgb(calc(1),2,3)',
		]
		const sizes = ['12px; position: fixed', '12em', '1e3px', 'calc(100vw)', '12', 'px', '12px ']
		const html = richTextToHtml(
			doc({
				type: 'paragraph',
				content: [
					...colors.map((color) => text('a', [{ type: 'textColor', attrs: { color } }])),
					...colors.map((color) => text('b', [{ type: 'backgroundColor', attrs: { color } }])),
					...sizes.map((size) => text('c', [{ type: 'fontSize', attrs: { size } }])),
				],
			}),
		)
		expect(html).not.toContain('style')
		expect(html).not.toContain('url(')
	})

	it('übernimmt beim Einlesen von HTML nur gültige Werte', () => {
		const json = generateJSON(
			'<p><span style="color: var(--x)">a</span><span style="font-size: 2em">b</span>' +
				'<span style="color: rgb(219, 115, 166)">c</span><span style="font-size: 24px">d</span>' +
				'<span style="background-color: #87cdcb">e</span></p>',
			richTextExtensions,
		)
		const marks = (json.content[0].content as { text: string; marks?: { type: string }[] }[]).map(
			(n) => [n.text, (n.marks ?? []).map((m) => m.type).join()],
		)
		expect(marks).toEqual([
			['ab', ''],
			['c', 'textColor'],
			['d', 'fontSize'],
			['e', 'backgroundColor'],
		])
	})

	it('merkt sich das Ergebnis je Dokument-Objekt und fällt bei ungültigem JSON auf Text zurück', () => {
		const value = doc({ type: 'paragraph', content: [text('x')] })
		expect(richTextToHtml(value)).toBe(richTextToHtml(value))
		const broken = doc({ type: 'gibtsnicht', content: [text('<b>roh</b>')] })
		expect(richTextToHtml(broken)).toBe('&lt;b&gt;roh&lt;/b&gt;')
		expect(richTextToHtml(undefined)).toBe('')
	})
})
