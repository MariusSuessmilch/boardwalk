/**
 * scripts/gen-openapi.ts — Generiert docs/api.openapi.json aus den Zod-Schemas.
 *
 * Ausführen mit: npm run docs:api
 * CI-Check:      npm run docs:api:check
 */

import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi'
import { writeFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { format, resolveConfig } from 'prettier'
import { registry } from '../server/openapi/registry.js'

const generator = new OpenApiGeneratorV31(registry.definitions)

const doc = generator.generateDocument({
	openapi: '3.1.0',
	info: {
		title: 'Boardwalk API',
		version: '0.0.0',
		description:
			'HTTP-Schnittstelle des Sync-Servers (Port 3002).\n\n' +
			'**Auth:** Die meisten Endpunkte erfordern ein gültiges Session-Token, ' +
			'entweder als `session`-Cookie (nach Nutzung eines Invite-Links) ' +
			'oder im `Authorization: Bearer <token>`-Header.',
	},
	servers: [{ url: 'http://localhost:3002', description: 'Lokaler Sync-Server' }],
	tags: [
		{ name: 'health', description: 'Server-Status' },
		{ name: 'auth', description: 'Authentifizierung und Nutzerverwaltung' },
		{ name: 'rooms', description: 'Board-Raumverwaltung und Reset' },
		{ name: 'board', description: 'Board-Dateien, Leitfaden und eingefrorene Folienstände' },
		{ name: 'kurs-boards', description: 'Kurs-Boards je Gruppe mit Gruppenlink' },
		{
			name: 'api-keys',
			description: 'API-Schlüssel für Maschinen und die ersten Routen, die sie annehmen',
		},
	],
})

const outPath = 'docs/api.openapi.json'
const absPath = resolve(outPath)
const prettierConfig = (await resolveConfig(absPath)) ?? {}
const raw = JSON.stringify(doc)
const formatted = await format(raw, { ...prettierConfig, parser: 'json', filepath: absPath })
writeFileSync(absPath, formatted)

const pathCount = Object.keys(doc.paths ?? {}).length
console.log(`Wrote ${outPath} (${pathCount} paths)`)
