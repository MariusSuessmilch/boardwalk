import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import {
	INHALT_SECURITY_HEADERS,
	PLAIN_TEXT_EXTENSIONS,
	inhaltContentType,
} from './server/board/inhalt-types.ts'

// Sync-Server-Port fürs Dev-Proxying; Standard 3002 (wie server/sync.ts ohne SYNC_PORT)
const syncPort = process.env.SYNC_PORT ?? '3002'
// Host-Header unverändert lassen: Der Sync-Server vergleicht ihn mit dem Origin der Seite (server/origin.ts). Die
// Kurzform als String setzt in Vite changeOrigin: true, dann lehnt er POST/PATCH/DELETE der eigenen Seite ab.
const sync = () => ({ target: `http://localhost:${syncPort}`, changeOrigin: false })

// Installation theme (public/theme/theme.css, fonts.json and group-names.json, not in Git): without it the board must look and work as the
// default, and the browser must not log an error for a missing stylesheet. The dev server and the build therefore
// provide an empty default for each missing file (an empty stylesheet, an empty font list, no group names). A theme file that exists
// in public/ is served and copied as usual.
const THEME_DEFAULTS: Record<string, { type: string; body: string }> = {
	'theme/theme.css': { type: 'text/css', body: '' },
	'theme/fonts.json': { type: 'application/json', body: '[]' },
	'theme/group-names.json': { type: 'application/json', body: '{}' },
}
function themeDefaults(): Plugin {
	const missing = (publicDir: string, file: string) => !existsSync(join(publicDir, file))
	let publicDir = ''
	return {
		name: 'board-theme-defaults',
		configResolved(config) {
			publicDir = config.publicDir
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const file = (req.url ?? '').split('?')[0].replace(/^\//, '')
				const fallback = THEME_DEFAULTS[file]
				if (!fallback || !missing(publicDir, file)) return next()
				res.setHeader('Content-Type', fallback.type)
				res.end(fallback.body)
			})
		},
		generateBundle() {
			for (const [file, { body }] of Object.entries(THEME_DEFAULTS)) {
				if (missing(publicDir, file)) this.emitFile({ type: 'asset', fileName: file, source: body })
			}
		},
	}
}

// /board-content/ in the dev server: every answer carries the restricting headers of server/board/inhalt-types.ts (the
// same as nginx and the sync server's /board/inhalt/), and what a browser would execute (html, htm, js, mjs, css, txt,
// md, csv) is served as text/plain, so the tests see what production sends. With BOARD_CONTENT_DIR (see
// server/board/content-dir.ts) the dev server answers every file from <dir>/public/board-content/ instead of
// public/board-content/, and answers 404 for what is not there (it never falls back to the repository's courses).
// `apply: 'serve'`: the variable is never read by a build, the built app has no such switch. Ignored under
// NODE_ENV=production like on the server. Without the variable only the plain-text kinds are answered here; the rest
// is left to Vite's static handler (which keeps Range and caching), after the headers are set.
function testContentRoot(): Plugin {
	const dir = process.env.NODE_ENV === 'production' ? '' : (process.env.BOARD_CONTENT_DIR ?? '')
	const root = dir
		? join(resolve(dir), 'public', 'board-content')
		: join(resolve('public'), 'board-content')
	return {
		name: 'board-test-content-root',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const url = (req.url ?? '').split('?')[0]
				if (!url.startsWith('/board-content/')) return next()
				for (const [name, value] of Object.entries(INHALT_SECURITY_HEADERS)) {
					res.setHeader(name, value)
				}
				if (req.method !== 'GET' && req.method !== 'HEAD') return next()
				let file = ''
				try {
					file = resolve(root, decodeURIComponent(url.slice('/board-content/'.length)))
				} catch {
					file = ''
				}
				const found = file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()
				if (!found && dir) {
					res.statusCode = 404
					res.end()
					return
				}
				if (!found || (!dir && !PLAIN_TEXT_EXTENSIONS.has(extname(file).toLowerCase()))) {
					return next()
				}
				res.setHeader('Content-Type', inhaltContentType(extname(file)))
				res.setHeader('Cache-Control', 'no-cache')
				res.end(req.method === 'HEAD' ? undefined : readFileSync(file))
			})
		},
	}
}

// https://vite.dev/config/
export default defineConfig({
	plugins: [react(), themeDefaults(), testContentRoot()],
	server: {
		// Only this computer. The dev server hands out every file of the project folder, so it must never be reachable
		// from the network; a group joins the board of `npm start` (scripts/start.ts). `--host` overrides this.
		host: 'localhost',
		// Second line for whoever opens it with --host: never the accounts, invite links and board data. The other
		// patterns are Vite's own defaults, which a list of one's own replaces.
		fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/data/**'] },
		proxy: {
			'/auth': sync(),
			// Machine API (API keys, /api/v1/*)
			'/api/': sync(),
			// Board-Sync (Hocuspocus) – boardWsUrl() zeigt auf den Vite-Host, egal welcher Port
			'/board-ws': { target: `ws://localhost:${syncPort}`, ws: true },
			// Board-Assets (Bilder/PDFs); mit Schrägstrich, damit /board-content und /board-ws nicht passen
			'/board/': sync(),
		},
	},
})
