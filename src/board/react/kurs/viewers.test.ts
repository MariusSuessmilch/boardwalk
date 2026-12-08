import { describe, expect, it } from 'vitest'
import { followCamera } from '../../sync'
import { getViewportPageBounds, type Box } from '../../core'
import { countViewers } from './viewers'

const PAGE = 'page:automation'
const mine: Box = { x: 1000, y: 500, w: 1440, h: 900 }

/** Ausschnitt einer Person, die mir folgt (wie FollowController), in ihrem eigenen Fenster. */
const follower = (w: number, h: number): Box =>
	getViewportPageBounds(followCamera(mine, { w, h }), { w, h })

const peer = (id: string, viewport?: Box, pageId = PAGE) => ({ user: { id }, pageId, viewport })

describe('countViewers', () => {
	it('Folgende zählen, auch mit anderem Seitenverhältnis (Notebook, Tablet, Telefon)', () => {
		const peers = [
			peer('a', follower(1440, 900)),
			peer('b', follower(1280, 800)),
			peer('c', follower(1180, 820)),
			peer('d', follower(390, 844)),
		]
		expect(countViewers(mine, PAGE, peers)).toBe(4)
	})

	it('wer woanders hinschaut, ganz herausgezoomt ist oder keinen Ausschnitt meldet, zählt nicht', () => {
		const peers = [
			peer('weg', { x: 5000, y: 500, w: 1440, h: 900 }),
			peer('uebersicht', { x: -20000, y: -10000, w: 60000, h: 40000 }),
			peer('nah', { x: 1700, y: 900, w: 200, h: 120 }),
			peer('ohne'),
			peer('andere-seite', follower(1440, 900), 'page:anders'),
		]
		expect(countViewers(mine, PAGE, peers)).toBe(0)
	})

	it('mehrere Tabs einer Person zählen einmal', () => {
		const peers = [peer('a', follower(1440, 900)), peer('a', follower(1280, 800))]
		expect(countViewers(mine, PAGE, peers)).toBe(1)
	})

	it('ohne eigenen Ausschnitt (Fenster noch nicht vermessen): 0', () => {
		expect(countViewers({ x: 0, y: 0, w: 0, h: 0 }, PAGE, [peer('a', mine)])).toBe(0)
	})
})
