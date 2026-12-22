import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { language } from './i18n'

document.documentElement.lang = language

// Druckansicht des Boards (Drucken im Browser): /neu/druck/<roomId>/<gruppe>
const isDruckRoute = window.location.pathname.startsWith('/neu/druck/')
// Trainer-Leitfaden im eigenen Fenster (zweiter Bildschirm), folgt dem Board im selben Browser
const isLeitfadenRoute = window.location.pathname === '/leitfaden'
// Beitritt zum Kurs-Board einer Gruppe: /g/<token> (ohne Board)
const isGruppeRoute = window.location.pathname.startsWith('/g/')

// /neu und /neu/ waren die Adresse des Boards im Parallelbetrieb mit tldraw; sie bleiben als Alias:
// Adresse auf / umschreiben (Query und Fragment bleiben), dann das Board zeigen.
if (/^\/neu\/?$/.test(window.location.pathname)) {
	window.history.replaceState(
		window.history.state,
		'',
		'/' + window.location.search + window.location.hash,
	)
}

const root = createRoot(document.getElementById('root')!)

if (isDruckRoute) {
	// Eigener Chunk; ohne StrictMode, damit im Dev nicht zwei Verbindungen entstehen
	void import('./board/react/print/PrintPage').then(({ default: PrintPage }) =>
		root.render(<PrintPage />),
	)
} else if (isLeitfadenRoute) {
	void import('./board/react/leitfaden/LeitfadenFenster').then(({ default: LeitfadenFenster }) =>
		root.render(
			<StrictMode>
				<LeitfadenFenster />
			</StrictMode>,
		),
	)
} else if (isGruppeRoute) {
	void import('./board/react/gruppe/GruppenBeitritt').then(({ default: GruppenBeitritt }) =>
		root.render(
			<StrictMode>
				<GruppenBeitritt />
			</StrictMode>,
		),
	)
} else {
	// Alles andere ist das Board (nginx liefert für jeden Pfad index.html)
	void import('./board/react/BoardPage').then(({ default: BoardPage }) =>
		root.render(
			<StrictMode>
				<BoardPage />
			</StrictMode>,
		),
	)
}
