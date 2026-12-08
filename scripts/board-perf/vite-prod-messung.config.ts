/**
 * Produktions-Build für Perf-Messungen der Route /neu: Projekt-Konfiguration, nur `import.meta.env.DEV` ist
 * auf `true` gesetzt. Damit bleibt der Mess-Handgriff `window.__board` (BoardPage.tsx) im Bundle; React läuft
 * trotzdem im Produktionsmodus (`process.env.NODE_ENV` bleibt `production`), Code ist minifiziert. Andere
 * DEV-Zweige: `?dev=1` (nur ohne Anmeldung, wird hier nicht benutzt) und Teile von App.tsx, die auf /neu
 * nicht laufen.
 *
 *   ./node_modules/.bin/vite build --config scripts/board-perf/vite-prod-messung.config.ts --outDir <dir> --emptyOutDir
 *   SYNC_PORT=<p> ./node_modules/.bin/vite preview --config scripts/board-perf/vite-prod-messung.config.ts \
 *     --outDir <dir> --port <v> --strictPort
 */
import base from '../../vite.config'

export default {
	...base,
	define: { ...base.define, 'import.meta.env.DEV': 'true' },
}
