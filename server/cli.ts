/**
 * server/cli.ts — CLI-Tool für User-Verwaltung
 *
 * Liest und schreibt direkt in server/data/users.json — kein HTTP-Server nötig.
 *
 * Befehle:
 *   npx tsx server/cli.ts seed       --email m@example.com --name Anna [--modul automation-engineer]
 *   npx tsx server/cli.ts add-user   --email a@example.com --name Anna --role teilnehmer [--course 001] [--modul automation-engineer]
 *   npx tsx server/cli.ts list-users
 *   npx tsx server/cli.ts set-role   --email a@example.com --role freelancer
 *   npx tsx server/cli.ts remove-user --email a@example.com
 *   npx tsx server/cli.ts end-sessions --email a@example.com
 *   npx tsx server/cli.ts reissue-invite --email a@example.com
 *   npx tsx server/cli.ts key create|list|revoke   (API keys, see server/cli-keys.ts)
 */

import {
	createUser,
	endSessions,
	reissueInvite,
	removeUser,
	setRole,
	setCourseId,
	listUsers,
	loadUsers,
	nutzerFehler,
	userModul,
	UserRole,
} from './auth.js'
import { courses } from './board/courses.js'
import type { BoardModul } from './board/module.js'
import { runKeyCli } from './cli-keys.js'

// ---------------------------------------------------------------------------
// Arg-Parsing
// ---------------------------------------------------------------------------

const args = process.argv.slice(2)
const command = args[0]

function getArg(name: string): string | undefined {
	const idx = args.indexOf(`--${name}`)
	return idx !== -1 ? args[idx + 1] : undefined
}

// Dev-Default für Invite-URLs (Nutzer sollten dies für Produktion anpassen)
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5173'

function inviteUrl(token: string): string {
	return `${BASE_URL}/auth/invite?token=${token}`
}

function validUntil(iso: string | undefined): string {
	return iso
		? new Date(iso).toLocaleString('de-DE', {
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
				hour: '2-digit',
				minute: '2-digit',
			})
		: 'unbekannt'
}

// ---------------------------------------------------------------------------
// Rollen-Validierung
// ---------------------------------------------------------------------------

const VALID_ROLES: UserRole[] = ['trainer', 'freelancer', 'teilnehmer']

function parseRole(raw: string | undefined): UserRole {
	if (!raw) {
		console.error('Fehler: --role fehlt. Gültige Werte: trainer, freelancer, teilnehmer')
		process.exit(1)
	}
	if (!VALID_ROLES.includes(raw as UserRole)) {
		console.error(
			`Fehler: Unbekannte Rolle "${raw}". Gültige Werte: trainer, freelancer, teilnehmer`,
		)
		process.exit(1)
	}
	return raw as UserRole
}

// ---------------------------------------------------------------------------
// Modul-Validierung
// ---------------------------------------------------------------------------

/** `--modul`; ohne Angabe `undefined` (der Nutzer gilt dann als Standardkurs). */
function parseModul(raw: string | undefined): BoardModul | undefined {
	if (raw === undefined) return undefined
	if (!courses().has(raw)) {
		const gueltig = courses().courses.map((c) => c.id)
		console.error(`Fehler: Unbekanntes Modul "${raw}". Gültige Werte: ${gueltig.join(', ')}`)
		process.exit(1)
	}
	return raw
}

/** Gast-Form `gast/…` und die Räume der Kurs-Boards (`vorlage`, `k-…`) gehören keinem gewöhnlichen Nutzer. */
function pruefeNutzer(email: string | undefined, courseId: string | undefined) {
	const fehler = nutzerFehler(email, courseId)
	if (fehler) {
		console.error(`Fehler: ${fehler}`)
		process.exit(1)
	}
}

// ---------------------------------------------------------------------------
// Befehle
// ---------------------------------------------------------------------------

function cmdSeed() {
	const email = getArg('email')
	const name = getArg('name')
	const modul = parseModul(getArg('modul'))

	if (!email || !name) {
		console.error('Fehler: --email und --name sind erforderlich.')
		console.error('Beispiel: npx tsx server/cli.ts seed --email trainer@example.com --name Anna')
		process.exit(1)
	}
	pruefeNutzer(email, undefined)

	const store = loadUsers()
	const existingCount = Object.keys(store.users).length

	if (existingCount > 0) {
		console.log(`ℹ Es existieren bereits ${existingCount} Nutzer. Seed wird übersprungen.`)
		console.log('Tipp: Nutze "add-user" um weitere Nutzer hinzuzufügen.')
		process.exit(0)
	}

	const { user, inviteToken } = createUser(email, name, 'trainer', '000', modul)
	console.log(`✓ Trainer angelegt: ${user.name} <${user.email}>`)
	console.log(`  Rolle:      ${user.role}`)
	console.log(`  Modul:      ${userModul(user)}`)
	console.log(`  Invite-URL: ${inviteUrl(inviteToken)}`)
	console.log(`  Gültig bis: ${validUntil(user.inviteExpiresAt)}`)
	console.log('')
	console.log('Hinweis: Für Produktion BASE_URL-Umgebungsvariable setzen.')
}

function cmdAddUser() {
	const email = getArg('email')
	const name = getArg('name')
	const role = parseRole(getArg('role'))
	const modul = parseModul(getArg('modul'))

	if (!email || !name) {
		console.error('Fehler: --email und --name sind erforderlich.')
		console.error(
			'Beispiel: npx tsx server/cli.ts add-user --email anna@example.com --name Anna --role teilnehmer',
		)
		process.exit(1)
	}

	const courseId = getArg('course') ?? '000'
	pruefeNutzer(email, courseId)

	try {
		const { user, inviteToken } = createUser(email, name, role, courseId, modul)
		console.log(`✓ Nutzer angelegt: ${user.name} <${user.email}>`)
		console.log(`  Rolle:      ${user.role}`)
		console.log(`  Kurs:       ${user.courseId}`)
		console.log(`  Modul:      ${userModul(user)}`)
		console.log(`  Invite-URL: ${inviteUrl(inviteToken)}`)
		console.log(`  Gültig bis: ${validUntil(user.inviteExpiresAt)}`)
		console.log('')
		console.log('Hinweis: Für Produktion BASE_URL-Umgebungsvariable setzen.')
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		console.error(`Fehler: ${message}`)
		process.exit(1)
	}
}

function cmdListUsers() {
	const users = listUsers()

	if (users.length === 0) {
		console.log(
			'Keine Nutzer vorhanden. Starte mit: npx tsx server/cli.ts seed --email ... --name ...',
		)
		return
	}

	console.log(`${users.length} Nutzer:\n`)

	// Spaltenbreiten bestimmen
	const colEmail = Math.max(5, ...users.map((u) => u.email.length))
	const colName = Math.max(4, ...users.map((u) => u.name.length))
	const colRole = Math.max(5, ...users.map((u) => u.role.length))
	const colCourse = Math.max(4, ...users.map((u) => (u.courseId ?? '000').length))
	const colModul = Math.max(5, ...users.map((u) => userModul(u).length))

	const header =
		'E-Mail'.padEnd(colEmail) +
		'  ' +
		'Name'.padEnd(colName) +
		'  ' +
		'Rolle'.padEnd(colRole) +
		'  ' +
		'Kurs'.padEnd(colCourse) +
		'  ' +
		'Modul'.padEnd(colModul) +
		'  ' +
		'Erstellt'

	const divider = '-'.repeat(header.length)

	console.log(header)
	console.log(divider)

	for (const u of users) {
		const created = new Date(u.createdAt).toLocaleString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
		})
		console.log(
			u.email.padEnd(colEmail) +
				'  ' +
				u.name.padEnd(colName) +
				'  ' +
				u.role.padEnd(colRole) +
				'  ' +
				(u.courseId ?? '000').padEnd(colCourse) +
				'  ' +
				userModul(u).padEnd(colModul) +
				'  ' +
				created,
		)
	}
}

function cmdSetRole() {
	const email = getArg('email')
	const role = parseRole(getArg('role'))

	if (!email) {
		console.error('Fehler: --email ist erforderlich.')
		console.error(
			'Beispiel: npx tsx server/cli.ts set-role --email anna@example.com --role freelancer',
		)
		process.exit(1)
	}

	const ok = setRole(email, role)
	if (!ok) {
		console.error(`Fehler: Nutzer "${email}" nicht gefunden.`)
		process.exit(1)
	}

	console.log(`✓ Rolle von "${email}" auf "${role}" gesetzt.`)
}

function cmdSetCourse() {
	const email = getArg('email')
	const courseId = getArg('course')

	if (!email || !courseId) {
		console.error('Fehler: --email und --course sind erforderlich.')
		console.error(
			'Beispiel: npx tsx server/cli.ts set-course --email anna@example.com --course 002',
		)
		process.exit(1)
	}
	pruefeNutzer(undefined, courseId)

	const ok = setCourseId(email, courseId)
	if (!ok) {
		console.error(`Fehler: Nutzer "${email}" nicht gefunden.`)
		process.exit(1)
	}

	console.log(`✓ Kurs-ID von "${email}" auf "${courseId}" gesetzt.`)
}

function cmdRemoveUser() {
	const email = getArg('email')

	if (!email) {
		console.error('Fehler: --email ist erforderlich.')
		console.error('Beispiel: npx tsx server/cli.ts remove-user --email anna@example.com')
		process.exit(1)
	}

	const ok = removeUser(email)
	if (!ok) {
		console.error(`Fehler: Nutzer "${email}" nicht gefunden.`)
		process.exit(1)
	}

	console.log(`✓ Nutzer "${email}" entfernt.`)
}

function cmdEndSessions() {
	const email = getArg('email')

	if (!email) {
		console.error('Fehler: --email ist erforderlich.')
		console.error('Beispiel: npx tsx server/cli.ts end-sessions --email anna@example.com')
		process.exit(1)
	}

	const ok = endSessions(email)
	if (!ok) {
		console.error(`Fehler: Nutzer "${email}" nicht gefunden.`)
		process.exit(1)
	}

	console.log(`✓ Alle Sitzungen von "${email}" beendet. Der Einladungslink gilt weiter.`)
}

function cmdReissueInvite() {
	const email = getArg('email')

	if (!email) {
		console.error('Fehler: --email ist erforderlich.')
		console.error('Beispiel: npx tsx server/cli.ts reissue-invite --email anna@example.com')
		process.exit(1)
	}

	const user = reissueInvite(email)
	if (!user) {
		console.error(`Fehler: Nutzer "${email}" nicht gefunden.`)
		process.exit(1)
	}

	console.log(`✓ Neuer Einladungslink für ${user.name} <${user.email}>`)
	console.log(`  Invite-URL: ${inviteUrl(user.inviteToken)}`)
	console.log(`  Gültig bis: ${validUntil(user.inviteExpiresAt)}`)
	console.log('  Der alte Link gilt nicht mehr, alle Sitzungen sind beendet.')
	console.log('')
	console.log('Hinweis: Für Produktion BASE_URL-Umgebungsvariable setzen.')
}

function printHelp() {
	console.log('Boardwalk CLI — User-Verwaltung')
	console.log('')
	console.log('Befehle:')
	console.log('  seed        --email <email> --name <name> [--modul <modul>]')
	console.log(
		'  add-user    --email <email> --name <name> --role <rolle> [--course <id>] [--modul <modul>]',
	)
	console.log('  list-users')
	console.log('  set-role    --email <email> --role <rolle>')
	console.log('  set-course  --email <email> --course <id>')
	console.log('  remove-user --email <email>')
	console.log('  end-sessions --email <email>   (alle Sitzungen beenden, Link bleibt gültig)')
	console.log('  reissue-invite --email <email> (neuer Link, alter Link und Sitzungen enden)')
	console.log('')
	console.log('  key         create|list|revoke   (API-Schlüssel für Maschinen, siehe: key help)')
	console.log('')
	console.log('Rollen: trainer | freelancer | teilnehmer')
	console.log(
		`Module: ${courses()
			.courses.map((c) => c.id)
			.join(
				' | ',
			)} (Standard: ${courses().defaultCourse() ?? 'keiner'}; je Nutzer, ein Raum kann Nutzer verschiedener Module haben)`,
	)
	console.log('')
	console.log('Umgebungsvariablen:')
	console.log('  BASE_URL    Basis-URL für Invite-Links (Standard: http://localhost:5173)')
	console.log('  INVITE_TTL_DAYS  Gültigkeit neuer Invite-Links in Tagen (Standard: 14)')
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

switch (command) {
	case 'seed':
		cmdSeed()
		break
	case 'add-user':
		cmdAddUser()
		break
	case 'list-users':
		cmdListUsers()
		break
	case 'set-role':
		cmdSetRole()
		break
	case 'set-course':
		cmdSetCourse()
		break
	case 'remove-user':
		cmdRemoveUser()
		break
	case 'end-sessions':
		cmdEndSessions()
		break
	case 'reissue-invite':
		cmdReissueInvite()
		break
	case 'key':
		runKeyCli(args.slice(1))
		break
	case '--help':
	case '-h':
	case 'help':
		printHelp()
		break
	default:
		if (command) {
			console.error(`Unbekannter Befehl: "${command}"`)
			console.error('')
		}
		printHelp()
		process.exit(command ? 1 : 0)
}
