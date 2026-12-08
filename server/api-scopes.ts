/**
 * server/api-scopes.ts: the rights an API key can carry. Pure data, shared by the server and the settings dialog.
 *
 * There is deliberately no scope for user management: the `/auth/users*` routes and the key routes themselves never
 * accept an API key.
 */

export const API_SCOPES = ['read', 'content:write', 'boards:write', 'results:read'] as const

export type ApiScope = (typeof API_SCOPES)[number]

export function isApiScope(value: unknown): value is ApiScope {
	return typeof value === 'string' && (API_SCOPES as readonly string[]).includes(value)
}
