import { useEffect, useRef } from 'react'
import { pageToScreen } from '../../core'
import { LASER_MAX_AGE_MS, pruneLaserPoints, type LaserPoint, type Peer } from '../../sync'
import { useBoard, useEditorState } from '../editor/context'
import './overlays.css'

/** Farbe der Laser-Spur (Live-Farbe, wie `--ui-live`) und Strichbreite an der Spitze (Bildschirm-px). */
const LASER_COLOR = '191, 47, 42'
const LASER_WIDTH = 6

/**
 * Laser-Spuren als Bildschirm-Overlay (Canvas): die eigene (lokal) und die der anderen (Presence). Pro Bild werden
 * abgelaufene Punkte entfernt (`pruneLaserPoints`), ältere Abschnitte verblassen und werden dünner. Die
 * Zeichenschleife läuft nur, solange es Punkte gibt; ohne Spur ist das Canvas 0 × 0 (in Bildgröße kostet es
 * Breite × Höhe × dpr² × 4 Byte, bei 1440 × 900 und Retina rund 21 MB).
 */
export function LaserTrails() {
	const editor = useBoard()
	const presence = useEditorState((_s, e) => e.presence)
	const ref = useRef<HTMLCanvasElement>(null)

	useEffect(() => {
		const canvas = ref.current
		const ctx = canvas?.getContext('2d')
		if (!canvas || !ctx) return
		let frame = 0
		let peers: readonly Peer[] = presence?.getPeers() ?? []

		const trails = (now: number): (readonly LaserPoint[])[] => {
			editor.pruneLaser(now)
			const all = [editor.getLive().laser]
			for (const peer of peers) {
				if (peer.pageId !== editor.pageId || !peer.laser) continue
				all.push(pruneLaserPoints(peer.laser.points, now))
			}
			return all.filter((points) => points.length > 0)
		}

		const draw = () => {
			frame = 0
			const now = Date.now()
			const list = trails(now)
			if (list.length === 0) {
				// Keine Spur mehr: Speicher des Canvas freigeben (0 × 0 leert es zugleich).
				if (canvas.width !== 0 || canvas.height !== 0) {
					canvas.width = 0
					canvas.height = 0
				}
				return
			}
			const dpr = window.devicePixelRatio || 1
			const w = canvas.clientWidth
			const h = canvas.clientHeight
			if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
				canvas.width = Math.round(w * dpr)
				canvas.height = Math.round(h * dpr)
			}
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
			ctx.clearRect(0, 0, w, h)
			const camera = editor.camera.camera
			ctx.lineCap = 'round'
			ctx.lineJoin = 'round'
			for (const points of list) {
				const screen = points.map((p) => ({ ...pageToScreen(camera, p), t: p.t }))
				for (let i = 1; i < screen.length; i++) {
					const a = screen[i - 1]
					const b = screen[i]
					const life = Math.max(0, 1 - (now - b.t) / LASER_MAX_AGE_MS)
					ctx.strokeStyle = `rgba(${LASER_COLOR}, ${life})`
					ctx.lineWidth = LASER_WIDTH * (0.35 + 0.65 * life)
					ctx.beginPath()
					ctx.moveTo(a.x, a.y)
					ctx.lineTo(b.x, b.y)
					ctx.stroke()
				}
				const head = screen[screen.length - 1]
				const life = Math.max(0, 1 - (now - head.t) / LASER_MAX_AGE_MS)
				ctx.fillStyle = `rgba(${LASER_COLOR}, ${life})`
				ctx.beginPath()
				ctx.arc(head.x, head.y, LASER_WIDTH * 0.75, 0, Math.PI * 2)
				ctx.fill()
			}
			frame = requestAnimationFrame(draw)
		}

		const wake = () => {
			if (!frame) frame = requestAnimationFrame(draw)
		}
		const hasLaser = () =>
			editor.getLive().laser.length > 0 || peers.some((p) => p.laser && p.pageId === editor.pageId)
		const unsubscribeLive = editor.subscribeLive(() => hasLaser() && wake())
		const unsubscribePeers = presence?.subscribePeers((next) => {
			peers = next
			if (hasLaser()) wake()
		})
		wake()
		return () => {
			cancelAnimationFrame(frame)
			unsubscribeLive()
			unsubscribePeers?.()
		}
	}, [editor, presence])

	return <canvas ref={ref} className="board-laser" width={0} height={0} aria-hidden="true" />
}
