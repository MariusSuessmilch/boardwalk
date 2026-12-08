/**
 * Browser end-to-end test: API keys for machines (settings dialog, /api/v1).
 *
 *   ./node_modules/.bin/tsx scripts/board-e2e/api-keys.ts [--port 5931] [--sync-port 3531]
 *       [--out <dir for screenshots>] [--headed]
 *
 * Runs on the helper (scripts/board-e2e/lib/board.ts): own sync server and Vite on the given ports, temporary data
 * directory, test course `sample`. A trainer and a freelancer open the template.
 *
 * Checks:
 *   1. The freelancer's settings dialog has no section „Zugangsschlüssel für Agenten“
 *   2. The trainer's has it, with an empty list
 *   3. The trainer creates a key (name, one right): the „shown once“ view shows a key of the documented format
 *   4. After „Fertig“ the key is nowhere in the page any more; the list shows the new key without its secret
 *   5. A request with the key to /api/v1/courses succeeds, on the sync server and through the Vite proxy
 *   6. After „Widerrufen“ (with the confirmation) the same request gets 401 on the next request
 * Screenshots (the section with a key listed, the „shown once“ view) go to --out. Exit code 1 on failure.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
	createStaff,
	openBoard,
	startStack,
	stopStack,
	type Account,
	type OpenBoard,
	type Stack,
} from './lib/board'

interface Args {
	port: number
	syncPort: number
	out: string
	headed: boolean
}

const ROOT = resolve(import.meta.dirname, '../..')
const COURSE = 'sample'
const KEY_FORMAT = /^bw_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/

function parseArgs(argv: string[]): Args {
	const args: Args = {
		port: 5931,
		syncPort: 3531,
		out: join(ROOT, 'reports/board-e2e'),
		headed: false,
	}
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]
		if (a === '--port') args.port = Number(argv[++i])
		else if (a === '--sync-port') args.syncPort = Number(argv[++i])
		else if (a === '--out') args.out = resolve(argv[++i])
		else if (a === '--headed') args.headed = true
		else throw new Error(`Unknown argument ${a}`)
	}
	return args
}

class Check {
	readonly results: { name: string; ok: boolean }[] = []
	expect(name: string, ok: boolean, detail = '') {
		this.results.push({ name, ok })
		console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` (${detail})` : ''}`)
	}
	get ok() {
		return this.results.every((r) => r.ok)
	}
}

/** Opens "Einstellungen ..." from the menu. */
async function openSettings(page: Page) {
	await page.locator('[data-board-menu]').click()
	await page.waitForSelector('.board-header-menu')
	await page.locator('[data-menu="settings"]').click()
	await page.waitForSelector('[data-settings]')
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	mkdirSync(args.out, { recursive: true })
	const check = new Check()
	let stack: Stack | null = null
	const browser = await chromium.launch({ headless: !args.headed })
	const opened: OpenBoard[] = []
	try {
		stack = await startStack({ port: args.port, syncPort: args.syncPort })
		const trainer: Account = await createStaff(stack, 'trainer', 'Tina Trainer')
		const freelancer: Account = await createStaff(stack, 'freelancer', 'Fred Freelancer')

		console.log('1. A freelancer sees no section')
		const f = await openBoard(browser, stack, freelancer, { template: COURSE })
		opened.push(f)
		await openSettings(f.page)
		check.expect(
			'no „Zugangsschlüssel für Agenten“ for a freelancer',
			(await f.page.locator('[data-settings-access-keys]').count()) === 0,
		)

		console.log('2. The trainer sees the section')
		const t = await openBoard(browser, stack, trainer, { template: COURSE })
		opened.push(t)
		const page = t.page
		await openSettings(page)
		await page.waitForSelector('[data-settings-access-keys]')
		check.expect(
			'section there, list empty',
			(await page.getByText('Noch keine Schlüssel.').count()) === 1,
		)

		console.log('3. Create a key')
		await page.getByRole('button', { name: 'Neuen Schlüssel erstellen' }).click()
		await page.getByLabel('Name').fill('E2E agent')
		await page.getByRole('checkbox', { name: /Kurse lesen/ }).check()
		await page.getByRole('button', { name: 'Erstellen', exact: true }).click()
		await page.waitForSelector('[data-access-key-once]')
		const key = await page.inputValue('.access-keys-secret')
		check.expect('the shown key has the documented format', KEY_FORMAT.test(key))
		check.expect(
			'the page says it is shown once',
			(await page.getByText(/wird nicht noch einmal angezeigt/).count()) === 1,
		)
		await page.screenshot({ path: join(args.out, 'shown-once.png') })

		console.log('4. Done: the key is gone from the page')
		await page.getByRole('button', { name: 'Fertig' }).click()
		await page.getByText('E2E agent').waitFor()
		const html = await page.content()
		check.expect('the key is nowhere in the page', !html.includes(key.slice(12)))
		await page.screenshot({ path: join(args.out, 'settings-section.png') })

		console.log('5. The key works')
		const call = (base: string) =>
			fetch(`${base}/api/v1/courses`, { headers: { Authorization: `Bearer ${key}` } })
		const direct = await call(stack.syncUrl)
		const body = (await direct.json()) as { courses?: { id: string }[] }
		check.expect(
			'GET /api/v1/courses on the sync server: 200 with the test courses',
			direct.status === 200 && !!body.courses?.some((c) => c.id === COURSE),
			`status ${direct.status}`,
		)
		const proxied = await call(stack.base)
		check.expect('through the Vite proxy: 200', proxied.status === 200, `status ${proxied.status}`)

		console.log('6. Revoke')
		const row = page.locator('li', { hasText: 'E2E agent' })
		await row.getByRole('button', { name: 'Widerrufen' }).click()
		await row.getByRole('button', { name: 'Ja, widerrufen' }).click()
		await page.getByText('Noch keine Schlüssel.').waitFor()
		const after = await call(stack.syncUrl)
		check.expect(
			'the next request with the revoked key gets 401',
			after.status === 401,
			`status ${after.status}`,
		)

		for (const o of opened) {
			const bad = o.errors.filter((e) => !/favicon|Failed to load resource/.test(e))
			check.expect(
				`no page errors (${o.page.url().slice(0, 30)})`,
				bad.length === 0,
				bad.join(' | '),
			)
		}
	} finally {
		for (const o of opened) await o.context.close().catch(() => {})
		await browser.close()
		if (stack) await stopStack(stack)
	}
	const failed = check.results.filter((r) => !r.ok).length
	console.log(`\n${check.results.length - failed} of ${check.results.length} checks passed`)
	process.exit(check.ok ? 0 : 1)
}

main().catch((err) => {
	console.error(err)
	process.exit(1)
})
