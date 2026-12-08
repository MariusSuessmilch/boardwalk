/**
 * server/board/presence.ts — Identität an den Client und Schutz der Presence.
 *
 * whoami: Nach dem Aufbau jeder Dokument-Verbindung schickt der Server eine
 * Stateless-Nachricht `{ type: 'whoami', userId, name, role, readOnly }`.
 * `readOnly` gilt für genau dieses Dokument.
 *
 * Awareness: Eine Verbindung darf nur ihren eigenen Awareness-Client setzen
 * und entfernen (ein Provider = ein Client). Die erste Meldung beansprucht die
 * clientId; gehört sie schon einer anderen Verbindung, darf nur derselbe
 * Nutzer sie übernehmen (Reconnect, bevor der Server die alte Verbindung
 * abgeräumt hat). `user` setzt der Server aus dem Kontext (`id`, `name`; die
 * E-Mail steht dort nie, `color` rechnet der Empfänger aus der `id`). `laser`
 * dürfen nur Trainer und Freelancer senden.
 */

import type { Connection, Document } from '@hocuspocus/server'
import type { BoardContext } from './auth.js'

export interface WhoamiMessage {
	type: 'whoami'
	userId: string
	name: string
	role: BoardContext['role']
	readOnly: boolean
}

export function isBoardContext(context: unknown): context is BoardContext {
	if (!context || typeof context !== 'object') return false
	const c = context as Partial<BoardContext>
	return typeof c.userId === 'string' && typeof c.name === 'string' && typeof c.role === 'string'
}

export function whoamiMessage(context: BoardContext, readOnly: boolean): WhoamiMessage {
	return {
		type: 'whoami',
		userId: context.userId,
		name: context.name,
		role: context.role,
		readOnly,
	}
}

export interface AwarenessGuardInput {
	document: Document
	/** `undefined` bei server-internen Änderungen (DirectConnection) */
	connection: Connection | undefined
	/** Mutierbar: clientId → State, wie von Hocuspocus übergeben */
	states: Map<number, Record<string, unknown>>
	/** Mutierbar: clientIds, die das Update entfernt */
	removedClients: Set<number>
}

/**
 * Schreibt ein eingehendes Awareness-Update so um, dass es nur den eigenen
 * Client der Verbindung betrifft und dessen `user` die Server-Identität trägt.
 * Mutiert `states` und `removedClients` in place (beforeHandleAwareness).
 */
export function guardAwarenessUpdate({
	document,
	connection,
	states,
	removedClients,
}: AwarenessGuardInput): void {
	if (!connection) return
	const context = connection.context
	if (!isBoardContext(context)) {
		states.clear()
		removedClients.clear()
		return
	}

	const own = document.getClients(connection)
	let claimed = own.size > 0
	for (const clientId of [...states.keys()]) {
		if (own.has(clientId)) continue
		if (!claimed) {
			const owner = findOwner(document, clientId, connection)
			if (!owner || (isBoardContext(owner.context) && owner.context.userId === context.userId)) {
				if (owner) document.getClients(owner).delete(clientId)
				own.add(clientId)
				claimed = true
				continue
			}
		}
		states.delete(clientId)
	}

	for (const clientId of [...removedClients]) {
		if (!own.has(clientId)) removedClients.delete(clientId)
	}

	const staff = context.role === 'trainer' || context.role === 'freelancer'
	for (const state of states.values()) {
		// Leerer State = Client ohne Presence (z. B. Export); bleibt leer.
		if (Object.keys(state).length === 0) continue
		state.user = { id: context.userId, name: context.name }
		if (!staff) delete state.laser
	}
}

function findOwner(
	document: Document,
	clientId: number,
	except: Connection,
): Connection | undefined {
	for (const connection of document.getConnections()) {
		if (connection !== except && document.getClients(connection).has(clientId)) return connection
	}
	return undefined
}
