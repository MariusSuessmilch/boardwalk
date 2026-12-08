import type { BoardContentManifest, ContentFrame } from '../../content/types'

const BASIS = '/board-content/fixture'

function frame(
	slug: string,
	x: number,
	y: number,
	extra: Partial<ContentFrame> = {},
): ContentFrame {
	return {
		id: `frame:${slug}`,
		miroFrameId: slug,
		folie: slug.replace('-', '/'),
		slug,
		gruppe: slug.split('-')[0],
		titel: `Folie ${slug}`,
		x,
		y,
		w: 3200,
		h: 2400,
		slide: {
			html: `${BASIS}/slides/${slug}.html`,
			thumb: `${BASIS}/thumbs/${slug}.webp`,
			width: 1200,
			height: 900,
		},
		links: [],
		kopiertexte: [],
		elemente: [],
		...extra,
	}
}

/** Drei Frames wie im Automation-Board: Miro-Koordinaten, Frames 3200 × 2400 bzw. eine breite Wand. */
export const fixtureManifest: BoardContentManifest = {
	version: 1,
	modul: 'fixture',
	quelle: {
		repo: 'course-materials',
		commit: '0000000',
		boardAbgeglichenAm: '2026-10-11',
		importiertAm: '2026-10-14T00:00:00.000Z',
	},
	page: { id: 'page:fixture', name: 'Fixture' },
	frames: [
		frame('tag01-05-checkin', 60300, 59000, {
			links: [
				{
					url: 'https://n8n.io/pricing/',
					label: 'Tarife: n8n.io',
					lage: 'fuss',
					herkunft: 'quelle',
				},
				{ url: 'https://zapier.com/pricing', label: 'Zapier', lage: 'fuss', herkunft: 'quelle' },
				{
					url: 'https://github.com/example',
					label: 'Workflow auf GitHub',
					lage: 'auf',
					box: { x: 145, y: 2332, w: 730, h: 51 },
					herkunft: 'miro',
				},
				{ url: 'https://docs.n8n.io/', label: 'n8n Docs', lage: 'auf', herkunft: 'quelle' },
			],
			kopiertexte: [
				{
					titel: 'Beispiel-Prompt',
					url: `${BASIS}/docs/tag01-05-checkin-1.txt`,
					herkunft: 'quelle',
				},
				{ titel: 'Ohne Titel', url: `${BASIS}/docs/tag01-05-checkin-2.txt`, herkunft: 'miro' },
			],
		}),
		frame('tag01-06-erwartung', 63900, 59000, {
			links: [
				{ url: 'https://example.com/unter', label: 'Darunter', lage: 'unter', herkunft: 'quelle' },
			],
			elemente: [
				{
					art: 'form',
					form: 'round_rectangle',
					box: { x: 700, y: 3050, w: 440, h: 100 },
					text: 'PFAD A',
					stil: {
						fill: '#5db8b5',
						color: '#ffffff',
						stroke: 'none',
						fontSize: '28',
						fontWeight: 'bold',
					},
				},
				{
					art: 'form',
					form: 'circle',
					box: { x: 165, y: 555, w: 90, h: 90 },
					text: '1',
					stil: { fill: '#cc8a7a', stroke: '#87cdcb', strokeDasharray: '5,5' },
				},
				{ art: 'text', box: { x: 270, y: 580, w: 400, h: 40 }, text: 'GRUPPE 1' },
				{ art: 'form', form: 'widgets_stack', box: { x: 284, y: 838, w: 0, h: 0 } },
				{ art: 'form', form: 'image', box: { x: 0, y: 0, w: 3200, h: 2400 } },
				{ art: 'form', form: 'connector', box: { x: 3200, y: 1200, w: 300, h: 10 } },
			],
		}),
		frame('tag02-23-ergebniswand', 60300, 72600, {
			w: 16000,
			h: 5200,
			slide: {
				html: `${BASIS}/slides/tag02-23-ergebniswand.html`,
				thumb: `${BASIS}/thumbs/tag02-23-ergebniswand.webp`,
				width: 6000,
				height: 1950,
			},
		}),
	],
}
