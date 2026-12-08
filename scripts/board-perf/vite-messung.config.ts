/**
 * Vite für Perf-Messungen: Projekt-Konfiguration ohne Datei-Watcher und ohne HMR, damit parallele Änderungen
 * im Worktree (auch verschachtelte .worktrees/) die gemessene Seite nicht mitten im Lauf neu laden. Eigener
 * Dependency-Cache, damit ein parallel laufender Dev-Server seinen Cache nicht neu optimieren muss.
 *
 *   npx vite --config scripts/board-perf/vite-messung.config.ts --port 5383 --strictPort
 */
import base from '../../vite.config'

export default {
	...base,
	cacheDir: 'node_modules/.vite-messung',
	server: { ...base.server, hmr: false, watch: null },
}
