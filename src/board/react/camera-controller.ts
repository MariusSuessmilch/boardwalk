import type { Camera, Size } from '../core'
import { NAV_ANIMATION_MS } from './constants'
import { interpolateCamera } from './input'

type Listener = (camera: Camera, viewport: Size) => void

interface Animation {
	from: Camera
	to: Camera
	start: number
	duration: number
	resolve: () => void
}

/**
 * Hält Kamera und Bildgröße außerhalb von React. Änderungen werden pro Bild (requestAnimationFrame)
 * gebündelt an die Abonnenten gemeldet; die setzen den Transform direkt am DOM.
 */
export class CameraController {
	camera: Camera = { x: 0, y: 0, z: 1 }
	viewport: Size = { w: 0, h: 0 }
	private raf = 0
	private animation: Animation | null = null
	private readonly listeners = new Set<Listener>()

	subscribe(listener: Listener): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/** Setzt die Kamera sofort (bricht eine laufende Animation ab). */
	set(camera: Camera): void {
		this.stopAnimation()
		this.camera = camera
		this.request()
	}

	update(fn: (camera: Camera, viewport: Size) => Camera): void {
		this.set(fn(this.camera, this.viewport))
	}

	setViewport(viewport: Size): void {
		this.viewport = viewport
		this.request()
	}

	/** Fährt die Kamera weich zum Ziel; das Promise löst sich am Ende oder beim Abbruch. */
	animateTo(to: Camera, duration = NAV_ANIMATION_MS): Promise<void> {
		this.stopAnimation()
		if (duration <= 0) {
			this.set(to)
			return Promise.resolve()
		}
		return new Promise((resolve) => {
			this.animation = { from: this.camera, to, start: performance.now(), duration, resolve }
			this.request()
		})
	}

	get animating(): boolean {
		return this.animation !== null
	}

	/** Wo die Kamera zur Ruhe kommt: Ziel der laufenden Fahrt, sonst die aktuelle Kamera. */
	get target(): Camera {
		return this.animation?.to ?? this.camera
	}

	dispose(): void {
		this.stopAnimation()
		if (this.raf) cancelAnimationFrame(this.raf)
		this.raf = 0
		this.listeners.clear()
	}

	private stopAnimation(): void {
		const running = this.animation
		this.animation = null
		running?.resolve()
	}

	private request(): void {
		if (!this.raf) this.raf = requestAnimationFrame(this.tick)
	}

	private tick = (now: number): void => {
		this.raf = 0
		const anim = this.animation
		if (anim) {
			const t = (now - anim.start) / anim.duration
			this.camera = interpolateCamera(anim.from, anim.to, t, this.viewport)
			if (t >= 1) {
				this.animation = null
				anim.resolve()
			} else {
				this.request()
			}
		}
		for (const listener of this.listeners) listener(this.camera, this.viewport)
	}
}
