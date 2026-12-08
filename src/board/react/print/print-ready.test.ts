// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { pendingPrintAssets } from './print-ready'

function img(parent: ParentNode & Node, src: string, complete: boolean, className = '') {
	const el = document.createElement('img')
	el.src = src
	el.className = className
	el.loading = 'lazy'
	Object.defineProperty(el, 'complete', { value: complete })
	parent.appendChild(el)
	return el
}

function frame(root: HTMLElement, ready: boolean) {
	const el = document.createElement('div')
	el.className = 'board-frame'
	if (ready) el.dataset.ready = '1'
	root.appendChild(el)
	return el
}

describe('pendingPrintAssets', () => {
	it('wartet auf alle Folien, Bilder (auch im Shadow DOM) und PDF-Seiten', () => {
		const root = document.createElement('div')
		const f1 = frame(root, true)
		frame(root, false)
		img(f1, 'http://x/thumb.webp', false, 'board-thumb') // Vorschaubild zählt nicht
		const shapeImg = img(f1, 'http://x/board/assets/k1/a.png', false)
		const host = document.createElement('div')
		host.className = 'board-slide-html'
		f1.appendChild(host)
		img(host.attachShadow({ mode: 'open' }), 'http://x/folie.png', false)
		const pdf = document.createElement('div')
		pdf.className = 'board-pdf-page'
		pdf.textContent = 'PDF wird geladen …'
		root.appendChild(pdf)

		expect(pendingPrintAssets(root, 2)).toEqual([
			'Folien 1/2',
			'http://x/board/assets/k1/a.png',
			'http://x/folie.png',
			'PDF-Seite',
		])
		// lazy → eager, damit Seiten außerhalb des Bildschirms laden
		expect(shapeImg.loading).toBe('eager')
	})

	it('fertig, wenn alles da ist; nicht ladbare PDFs blockieren nicht', () => {
		const root = document.createElement('div')
		const f = frame(root, true)
		img(f, 'http://x/a.png', true)
		const pdf = document.createElement('div')
		pdf.className = 'board-pdf-page'
		pdf.textContent = 'PDF nicht ladbar'
		root.appendChild(pdf)
		expect(pendingPrintAssets(root, 1)).toEqual([])
	})
})
