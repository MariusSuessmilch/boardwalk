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

import { currentLanguage, t } from './language.js'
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

const dateLocale = () => (currentLanguage() === 'de' ? 'de-DE' : 'en-GB')

function validUntil(iso: string | undefined): string {
	return iso
		? new Date(iso).toLocaleString(dateLocale(), {
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
				hour: '2-digit',
				minute: '2-digit',
			})
		: t('unknown', 'unbekannt')
}

// ---------------------------------------------------------------------------
// Rollen-Validierung
// ---------------------------------------------------------------------------

const VALID_ROLES: UserRole[] = ['trainer', 'freelancer', 'teilnehmer']

function parseRole(raw: string | undefined): UserRole {
	if (!raw) {
		console.error(
			t(
				'Error: --role is missing. Allowed values: trainer, freelancer, teilnehmer',
				'Fehler: --role fehlt. Gültige Werte: trainer, freelancer, teilnehmer',
			),
		)
		process.exit(1)
	}
	if (!VALID_ROLES.includes(raw as UserRole)) {
		console.error(
			t(
				`Error: unknown role "${raw}". Allowed values: trainer, freelancer, teilnehmer`,
				`Fehler: Unbekannte Rolle "${raw}". Gültige Werte: trainer, freelancer, teilnehmer`,
			),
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
		console.error(
			t(
				`Error: unknown course "${raw}". Allowed values: ${gueltig.join(', ')}`,
				`Fehler: Unbekanntes Modul "${raw}". Gültige Werte: ${gueltig.join(', ')}`,
			),
		)
		process.exit(1)
	}
	return raw
}

/** Gast-Form `gast/…` und die Räume der Kurs-Boards (`vorlage`, `k-…`) gehören keinem gewöhnlichen Nutzer. */
function pruefeNutzer(email: string | undefined, courseId: string | undefined) {
	const fehler = nutzerFehler(email, courseId)
	if (fehler) {
		console.error(`${t('Error', 'Fehler')}: ${fehler}`)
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
		console.error(
			t('Error: --email and --name are required.', 'Fehler: --email und --name sind erforderlich.'),
		)
		console.error(
			t(
				'Example: npx tsx server/cli.ts seed --email trainer@example.com --name Anna',
				'Beispiel: npx tsx server/cli.ts seed --email trainer@example.com --name Anna',
			),
		)
		process.exit(1)
	}
	pruefeNutzer(email, undefined)

	const store = loadUsers()
	const existingCount = Object.keys(store.users).length

	if (existingCount > 0) {
		console.log(
			t(
				`ℹ There are already ${existingCount} accounts. Skipping seed.`,
				`ℹ Es existieren bereits ${existingCount} Nutzer. Seed wird übersprungen.`,
			),
		)
		console.log(
			t(
				'Tip: use "add-user" to add more people.',
				'Tipp: Nutze "add-user" um weitere Nutzer hinzuzufügen.',
			),
		)
		process.exit(0)
	}

	const { user, inviteToken } = createUser(email, name, 'trainer', '000', modul)
	console.log(
		t(
			`✓ Trainer created: ${user.name} <${user.email}>`,
			`✓ Trainer angelegt: ${user.name} <${user.email}>`,
		),
	)
	console.log(t(`  Role:       ${user.role}`, `  Rolle:      ${user.role}`))
	console.log(t(`  Course:     ${userModul(user)}`, `  Modul:      ${userModul(user)}`))
	console.log(`  Invite-URL: ${inviteUrl(inviteToken)}`)
	console.log(
		t(
			`  Valid until: ${validUntil(user.inviteExpiresAt)}`,
			`  Gültig bis: ${validUntil(user.inviteExpiresAt)}`,
		),
	)
	console.log('')
	console.log(
		t(
			'Note: set the BASE_URL environment variable for production.',
			'Hinweis: Für Produktion BASE_URL-Umgebungsvariable setzen.',
		),
	)
}

function cmdAddUser() {
	const email = getArg('email')
	const name = getArg('name')
	const role = parseRole(getArg('role'))
	const modul = parseModul(getArg('modul'))

	if (!email || !name) {
		console.error(
			t('Error: --email and --name are required.', 'Fehler: --email und --name sind erforderlich.'),
		)
		console.error(
			t(
				'Example: npx tsx server/cli.ts add-user --email anna@example.com --name Anna --role teilnehmer',
				'Beispiel: npx tsx server/cli.ts add-user --email anna@example.com --name Anna --role teilnehmer',
			),
		)
		process.exit(1)
	}

	const courseId = getArg('course') ?? '000'
	pruefeNutzer(email, courseId)

	try {
		const { user, inviteToken } = createUser(email, name, role, courseId, modul)
		console.log(
			t(
				`✓ Account created: ${user.name} <${user.email}>`,
				`✓ Nutzer angelegt: ${user.name} <${user.email}>`,
			),
		)
		console.log(t(`  Role:       ${user.role}`, `  Rolle:      ${user.role}`))
		console.log(t(`  Room:       ${user.courseId}`, `  Kurs:       ${user.courseId}`))
		console.log(t(`  Course:     ${userModul(user)}`, `  Modul:      ${userModul(user)}`))
		console.log(`  Invite-URL: ${inviteUrl(inviteToken)}`)
		console.log(
			t(
				`  Valid until: ${validUntil(user.inviteExpiresAt)}`,
				`  Gültig bis: ${validUntil(user.inviteExpiresAt)}`,
			),
		)
		console.log('')
		console.log(
			t(
				'Note: set the BASE_URL environment variable for production.',
				'Hinweis: Für Produktion BASE_URL-Umgebungsvariable setzen.',
			),
		)
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		console.error(`${t('Error', 'Fehler')}: ${message}`)
		process.exit(1)
	}
}

function cmdListUsers() {
	const users = listUsers()

	if (users.length === 0) {
		console.log(
			t(
				'No accounts yet. Start with: npx tsx server/cli.ts seed --email ... --name ...',
				'Keine Nutzer vorhanden. Starte mit: npx tsx server/cli.ts seed --email ... --name ...',
			),
		)
		return
	}

	console.log(
		t(
			`${users.length} ${users.length === 1 ? 'account' : 'accounts'}:\n`,
			`${users.length} Nutzer:\n`,
		),
	)

	const titel = {
		email: t('Email', 'E-Mail'),
		role: t('Role', 'Rolle'),
		course: t('Room', 'Kurs'),
		modul: t('Course', 'Modul'),
		created: t('Created', 'Erstellt'),
	}

	// Spaltenbreiten bestimmen
	const colEmail = Math.max(5, ...users.map((u) => u.email.length))
	const colName = Math.max(4, ...users.map((u) => u.name.length))
	const colRole = Math.max(titel.role.length, ...users.map((u) => u.role.length))
	const colCourse = Math.max(titel.course.length, ...users.map((u) => (u.courseId ?? '000').length))
	const colModul = Math.max(titel.modul.length, ...users.map((u) => userModul(u).length))

	const header =
		titel.email.padEnd(colEmail) +
		'  ' +
		'Name'.padEnd(colName) +
		'  ' +
		titel.role.padEnd(colRole) +
		'  ' +
		titel.course.padEnd(colCourse) +
		'  ' +
		titel.modul.padEnd(colModul) +
		'  ' +
		titel.created

	const divider = '-'.repeat(header.length)

	console.log(header)
	console.log(divider)

	for (const u of users) {
		const created = new Date(u.createdAt).toLocaleString(dateLocale(), {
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
		console.error(t('Error: --email is required.', 'Fehler: --email ist erforderlich.'))
		console.error(
			t(
				'Example: npx tsx server/cli.ts set-role --email anna@example.com --role freelancer',
				'Beispiel: npx tsx server/cli.ts set-role --email anna@example.com --role freelancer',
			),
		)
		process.exit(1)
	}

	const ok = setRole(email, role)
	if (!ok) {
		console.error(
			t(`Error: no account "${email}" found.`, `Fehler: Nutzer "${email}" nicht gefunden.`),
		)
		process.exit(1)
	}

	console.log(
		t(`✓ Role of "${email}" set to "${role}".`, `✓ Rolle von "${email}" auf "${role}" gesetzt.`),
	)
}

function cmdSetCourse() {
	const email = getArg('email')
	const courseId = getArg('course')

	if (!email || !courseId) {
		console.error(
			t(
				'Error: --email and --course are required.',
				'Fehler: --email und --course sind erforderlich.',
			),
		)
		console.error(
			t(
				'Example: npx tsx server/cli.ts set-course --email anna@example.com --course 002',
				'Beispiel: npx tsx server/cli.ts set-course --email anna@example.com --course 002',
			),
		)
		process.exit(1)
	}
	pruefeNutzer(undefined, courseId)

	const ok = setCourseId(email, courseId)
	if (!ok) {
		console.error(
			t(`Error: no account "${email}" found.`, `Fehler: Nutzer "${email}" nicht gefunden.`),
		)
		process.exit(1)
	}

	console.log(
		t(
			`✓ Room of "${email}" set to "${courseId}".`,
			`✓ Kurs-ID von "${email}" auf "${courseId}" gesetzt.`,
		),
	)
}

function cmdRemoveUser() {
	const email = getArg('email')

	if (!email) {
		console.error(t('Error: --email is required.', 'Fehler: --email ist erforderlich.'))
		console.error(
			t(
				'Example: npx tsx server/cli.ts remove-user --email anna@example.com',
				'Beispiel: npx tsx server/cli.ts remove-user --email anna@example.com',
			),
		)
		process.exit(1)
	}

	const ok = removeUser(email)
	if (!ok) {
		console.error(
			t(`Error: no account "${email}" found.`, `Fehler: Nutzer "${email}" nicht gefunden.`),
		)
		process.exit(1)
	}

	console.log(t(`✓ Account "${email}" removed.`, `✓ Nutzer "${email}" entfernt.`))
}

function cmdEndSessions() {
	const email = getArg('email')

	if (!email) {
		console.error(t('Error: --email is required.', 'Fehler: --email ist erforderlich.'))
		console.error(
			t(
				'Example: npx tsx server/cli.ts end-sessions --email anna@example.com',
				'Beispiel: npx tsx server/cli.ts end-sessions --email anna@example.com',
			),
		)
		process.exit(1)
	}

	const ok = endSessions(email)
	if (!ok) {
		console.error(
			t(`Error: no account "${email}" found.`, `Fehler: Nutzer "${email}" nicht gefunden.`),
		)
		process.exit(1)
	}

	console.log(
		t(
			`✓ All sessions of "${email}" ended. The invite link still works.`,
			`✓ Alle Sitzungen von "${email}" beendet. Der Einladungslink gilt weiter.`,
		),
	)
}

function cmdReissueInvite() {
	const email = getArg('email')

	if (!email) {
		console.error(t('Error: --email is required.', 'Fehler: --email ist erforderlich.'))
		console.error(
			t(
				'Example: npx tsx server/cli.ts reissue-invite --email anna@example.com',
				'Beispiel: npx tsx server/cli.ts reissue-invite --email anna@example.com',
			),
		)
		process.exit(1)
	}

	const user = reissueInvite(email)
	if (!user) {
		console.error(
			t(`Error: no account "${email}" found.`, `Fehler: Nutzer "${email}" nicht gefunden.`),
		)
		process.exit(1)
	}

	console.log(
		t(
			`✓ New invite link for ${user.name} <${user.email}>`,
			`✓ Neuer Einladungslink für ${user.name} <${user.email}>`,
		),
	)
	console.log(`  Invite-URL: ${inviteUrl(user.inviteToken)}`)
	console.log(
		t(
			`  Valid until: ${validUntil(user.inviteExpiresAt)}`,
			`  Gültig bis: ${validUntil(user.inviteExpiresAt)}`,
		),
	)
	console.log(
		t(
			'  The old link no longer works and all sessions have ended.',
			'  Der alte Link gilt nicht mehr, alle Sitzungen sind beendet.',
		),
	)
	console.log('')
	console.log(
		t(
			'Note: set the BASE_URL environment variable for production.',
			'Hinweis: Für Produktion BASE_URL-Umgebungsvariable setzen.',
		),
	)
}

function printHelp() {
	console.log(t('Boardwalk CLI: manage accounts', 'Boardwalk CLI — User-Verwaltung'))
	console.log('')
	console.log(t('Commands:', 'Befehle:'))
	console.log(
		t(
			'  seed        --email <email> --name <name> [--modul <course>]',
			'  seed        --email <email> --name <name> [--modul <modul>]',
		),
	)
	console.log(
		t(
			'  add-user    --email <email> --name <name> --role <role> [--course <id>] [--modul <course>]',
			'  add-user    --email <email> --name <name> --role <rolle> [--course <id>] [--modul <modul>]',
		),
	)
	console.log('  list-users')
	console.log(
		t(
			'  set-role    --email <email> --role <role>',
			'  set-role    --email <email> --role <rolle>',
		),
	)
	console.log('  set-course  --email <email> --course <id>')
	console.log('  remove-user --email <email>')
	console.log(
		t(
			'  end-sessions --email <email>   (end all sessions, the link stays valid)',
			'  end-sessions --email <email>   (alle Sitzungen beenden, Link bleibt gültig)',
		),
	)
	console.log(
		t(
			'  reissue-invite --email <email> (new link, the old link and all sessions end)',
			'  reissue-invite --email <email> (neuer Link, alter Link und Sitzungen enden)',
		),
	)
	console.log('')
	console.log(
		t(
			'  key         create|list|revoke   (API keys for machines, see: key help)',
			'  key         create|list|revoke   (API-Schlüssel für Maschinen, siehe: key help)',
		),
	)
	console.log('')
	console.log(
		t('Roles: trainer | freelancer | teilnehmer', 'Rollen: trainer | freelancer | teilnehmer'),
	)
	const ids = courses()
		.courses.map((c) => c.id)
		.join(' | ')
	const standard = courses().defaultCourse() ?? t('none', 'keiner')
	console.log(
		t(
			`Courses: ${ids} (default: ${standard}; set per person, a room can have people from different courses)`,
			`Module: ${ids} (Standard: ${standard}; je Nutzer, ein Raum kann Nutzer verschiedener Module haben)`,
		),
	)
	console.log('')
	console.log(t('Environment variables:', 'Umgebungsvariablen:'))
	console.log(
		t(
			'  BASE_URL    base URL for invite links (default: http://localhost:5173)',
			'  BASE_URL    Basis-URL für Invite-Links (Standard: http://localhost:5173)',
		),
	)
	console.log(
		t(
			'  INVITE_TTL_DAYS  how many days new invite links stay valid (default: 14)',
			'  INVITE_TTL_DAYS  Gültigkeit neuer Invite-Links in Tagen (Standard: 14)',
		),
	)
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
			console.error(t(`Unknown command: "${command}"`, `Unbekannter Befehl: "${command}"`))
			console.error('')
		}
		printHelp()
		process.exit(command ? 1 : 0)
}
