/**
 * server/cli-keys.ts: `npm run auth:key -- create|list|revoke`, for a server without a browser at hand.
 *
 *   npm run auth:key -- create --email <trainer> --name <name> --scopes <a,b> [--days 90]
 *   npm run auth:key -- list
 *   npm run auth:key -- revoke --id <id>
 *
 * Works on `<AUTH_DATA_DIR>/api-keys.json` directly. A running sync server notices the changed file on its next
 * request (server/api-keys.ts), so a key created or revoked here works or stops working at once. `create` prints the key
 * once; it cannot be shown again.
 */

import { API_SCOPES } from './api-scopes.js'
import { ApiKeyInputError, ApiKeyLimitError, apiKeys, createApiKey } from './api-keys.js'
import { getUser } from './auth.js'

function fail(message: string): never {
	console.error(`Error: ${message}`)
	process.exit(1)
}

function printHelp() {
	console.log('API keys for machines')
	console.log('')
	console.log('  key create --email <trainer> --name <name> --scopes <a,b> [--days 90]')
	console.log('  key list')
	console.log('  key revoke --id <id>')
	console.log('')
	console.log(`Scopes: ${API_SCOPES.join(', ')}`)
	console.log('Days: 1 to 365 (default 90), a key never lives longer.')
}

function create(arg: (name: string) => string | undefined) {
	const email = arg('email')
	const name = arg('name')
	const scopesRaw = arg('scopes')
	if (!email || !name || !scopesRaw) fail('--email, --name and --scopes are required.')

	const user = getUser(email)
	if (!user) fail(`No account "${email}".`)
	if (user.role !== 'trainer') fail(`"${email}" is not a trainer; only trainers get API keys.`)

	const daysRaw = arg('days')
	const days = daysRaw === undefined ? undefined : /^\d+$/.test(daysRaw) ? Number(daysRaw) : NaN

	try {
		const { key, record } = createApiKey(apiKeys(), {
			user: user.email,
			name,
			scopes: scopesRaw.split(',').map((s) => s.trim()),
			days,
		})
		console.log(`Created API key "${record.name}" for ${user.email}`)
		console.log(`  Id:      ${record.id}`)
		console.log(`  Scopes:  ${record.scopes.join(', ')}`)
		console.log(`  Expires: ${record.expiresAt}`)
		console.log('')
		console.log(`Key: ${key}`)
		console.log('')
		console.log(
			'This is the only time the key is shown. Store it now, for example as BOARDWALK_API_KEY.',
		)
	} catch (err) {
		if (err instanceof ApiKeyInputError || err instanceof ApiKeyLimitError) fail(err.message)
		throw err
	}
}

function list() {
	const keys = apiKeys()
		.list()
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
	if (keys.length === 0) {
		console.log('No API keys.')
		return
	}
	const now = Date.now()
	for (const k of keys) {
		const user = getUser(k.user)
		const status =
			!user || user.role !== 'trainer'
				? 'void (account gone or no longer a trainer)'
				: Date.parse(k.expiresAt) <= now
					? 'expired'
					: 'active'
		console.log(
			[
				k.id,
				k.name,
				k.user,
				k.scopes.join(','),
				`expires ${k.expiresAt}`,
				`last used ${k.lastUsedAt ?? 'never'}`,
				status,
			].join('  '),
		)
	}
}

function revoke(arg: (name: string) => string | undefined) {
	const id = arg('id')
	if (!id) fail('--id is required.')
	if (!apiKeys().revoke(id)) fail(`No API key with id "${id}".`)
	console.log(`Revoked API key ${id}.`)
}

/** `args` are the arguments after `key`: the subcommand and its flags. */
export function runKeyCli(args: string[]): void {
	const arg = (name: string) => {
		const idx = args.indexOf(`--${name}`)
		return idx !== -1 ? args[idx + 1] : undefined
	}
	switch (args[0]) {
		case 'create':
			return create(arg)
		case 'list':
			return list()
		case 'revoke':
			return revoke(arg)
		case 'help':
		case '--help':
		case undefined:
			return printHelp()
		default:
			console.error(`Unknown subcommand: "${args[0]}"`)
			printHelp()
			process.exit(1)
	}
}
