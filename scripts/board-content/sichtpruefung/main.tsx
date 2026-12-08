/**
 * Sichtprüfung der Content-Darstellung ohne Board-Seite (Kamera, Sync, Werkzeuge): Frames aus dem Manifest in
 * Weltkoordinaten, eingepasst ins Fenster, mit Verbindern (layoutFrames), optional ein Kopiertext im Panel.
 *
 *   Vite-Dev-Server, dann /scripts/board-content/sichtpruefung/index.html?frames=<slug>,<slug>[&doc=<slug>:<n>][&lod=thumb]
 *   [&modul=<modul>] (Standard demo)
 *
 * Screenshots: scripts/board-content/sichtpruefung/screenshots.ts.
 */
import { StrictMode, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { unionBoxes } from '../../../src/board/core'
import type { BoardContentManifest, ContentDoc } from '../../../src/board/content/types'
import '../../../src/board/react/fonts.css'
import '../../../src/board/react/board.css'
import { DocPanel } from '../../../src/board/react/DocPanel'
import { FrameLabel, FrameView } from '../../../src/board/react/FrameView'
import { layoutFrames } from '../../../src/board/react/layout'
import type { Lod } from '../../../src/board/react/view'

const MODUL = new URLSearchParams(location.search).get('modul') ?? 'demo'
const MANIFEST_URL = `/board-content/${encodeURIComponent(MODUL)}/manifest.json`
const RAND = 40

function Sicht({ manifest }: { manifest: BoardContentManifest }) {
	const params = new URLSearchParams(location.search)
	const slugs = (params.get('frames') ?? '').split(',').filter(Boolean)
	const lod = (params.get('lod') ?? 'html') as Lod
	const docParam = params.get('doc')
	const layouts = useMemo(() => layoutFrames(manifest), [manifest])
	const gezeigt = layouts.filter((l) => slugs.includes(l.frame.slug))
	const [doc, setDoc] = useState<ContentDoc | null>(() => {
		if (!docParam) return null
		const [slug, n] = docParam.split(':')
		return manifest.frames.find((f) => f.slug === slug)?.kopiertexte[Number(n) - 1] ?? null
	})
	const [groesse, setGroesse] = useState({ w: innerWidth, h: innerHeight })
	useEffect(() => {
		const onResize = () => setGroesse({ w: innerWidth, h: innerHeight })
		addEventListener('resize', onResize)
		return () => removeEventListener('resize', onResize)
	}, [])
	const box = unionBoxes(gezeigt.map((l) => l.extent))
	if (!box) return <p>Keine Frames: ?frames=&lt;slug&gt;,…</p>
	const breite = doc ? groesse.w - 512 : groesse.w
	const z = Math.min((breite - 2 * RAND) / box.w, (groesse.h - 2 * RAND) / box.h)
	const welt = {
		transform: `translate(${RAND - box.x * z}px, ${RAND - box.y * z}px) scale(${z})`,
		'--z': z,
		'--inv-z': 1 / z,
	} as CSSProperties
	return (
		<div className="board-root">
			<div className="board-viewport" data-sicht-zoom={z.toFixed(4)}>
				<div className="board-world" style={welt}>
					{gezeigt.map((l) => (
						<FrameView key={l.frame.id} layout={l} lod={lod} onOpenDoc={setDoc} />
					))}
					<div className="board-labels">
						{gezeigt.map((l) => (
							<FrameLabel key={l.frame.id} layout={l} />
						))}
					</div>
				</div>
			</div>
			{doc && <DocPanel key={doc.url} doc={doc} onClose={() => setDoc(null)} />}
		</div>
	)
}

fetch(MANIFEST_URL)
	.then((r) => r.json() as Promise<BoardContentManifest>)
	.then((manifest) =>
		createRoot(document.getElementById('root')!).render(
			<StrictMode>
				<Sicht manifest={manifest} />
			</StrictMode>,
		),
	)
