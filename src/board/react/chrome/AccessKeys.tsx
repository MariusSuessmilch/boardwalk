import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { API_SCOPES, type ApiScope } from '../../../../server/api-scopes'
import { copyText } from '../copy-text'

/** What the list route answers (server/api-key-routes.ts); never a secret. */
interface ListedKey {
	id: string
	name: string
	scopes: ApiScope[]
	createdAt: string
	lastUsedAt: string | null
	expiresAt: string
	status: 'active' | 'expired' | 'void'
	mine: boolean
	ownerName: string | null
}

const RIGHTS: Record<ApiScope, { label: string; line: string }> = {
	read: { label: 'Kurse lesen', line: 'Die Liste der Kurse und ihre Eigenschaften abrufen.' },
	'content:write': {
		label: 'Inhalte schreiben',
		line: 'Kursinhalte (Folien, Quiz, Dateien) auf den Server laden.',
	},
	'boards:write': {
		label: 'Boards schreiben',
		line: 'Vorlagen und Kurs-Boards anlegen und ändern.',
	},
	'results:read': {
		label: 'Ergebnisse lesen',
		line: 'Antworten und Ergebnisse aus Kurs-Boards abrufen.',
	},
}

const LIFETIMES = [30, 90, 180, 365]

const date = (iso: string) => new Date(iso).toLocaleDateString('de-DE')

async function errorOf(res: Response): Promise<string> {
	try {
		const body = (await res.json()) as { error?: unknown }
		if (typeof body.error === 'string') return body.error
	} catch {
		// no JSON body
	}
	return `Anfrage fehlgeschlagen (HTTP ${res.status})`
}

/** The key, shown once. It lives only in the props of this view; the parent drops it on „Fertig“. */
function ShownOnce({ secret, onDone }: { secret: string; onDone: () => void }) {
	const [copied, setCopied] = useState(false)
	const [failed, setFailed] = useState(false)
	return (
		<div className="access-keys-once" data-access-key-once="">
			<p>
				<strong>Der Schlüssel ist erstellt.</strong> Er wird nicht noch einmal angezeigt. Kopiere
				ihn jetzt und bewahre ihn sicher auf, zum Beispiel als Umgebungsvariable BOARDWALK_API_KEY.
				Geht er verloren, widerrufst du ihn und erstellst einen neuen.
			</p>
			<input
				className="access-keys-secret"
				type="text"
				readOnly
				value={secret}
				aria-label="Neuer Zugangsschlüssel"
				onFocus={(e) => e.currentTarget.select()}
			/>
			<div className="access-keys-actions">
				<button
					type="button"
					className="access-keys-btn"
					onClick={() => {
						copyText(secret).then(
							() => {
								setCopied(true)
								setFailed(false)
							},
							() => setFailed(true),
						)
					}}
				>
					Kopieren
				</button>
				<button type="button" className="access-keys-btn" onClick={onDone}>
					Fertig
				</button>
				{copied && <span className="ui-setting-info">Kopiert.</span>}
				{failed && <span className="ui-setting-info">Kopieren nicht möglich, bitte von Hand.</span>}
			</div>
		</div>
	)
}

function CreateForm({
	onCreated,
	onCancel,
}: {
	onCreated: (secret: string) => void
	onCancel: () => void
}) {
	const nameId = useId()
	const daysId = useId()
	const [name, setName] = useState('')
	const [scopes, setScopes] = useState<ApiScope[]>([])
	const [days, setDays] = useState(90)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const submit = async () => {
		setBusy(true)
		setError(null)
		try {
			const res = await fetch('/api/v1/keys', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: name.trim(), scopes, days }),
			})
			if (!res.ok) {
				setError(await errorOf(res))
				return
			}
			const body = (await res.json()) as { key?: unknown }
			if (typeof body.key !== 'string') {
				setError('Unerwartete Antwort des Servers.')
				return
			}
			onCreated(body.key)
		} catch {
			setError('Der Server ist nicht erreichbar.')
		} finally {
			setBusy(false)
		}
	}

	return (
		<form
			className="access-keys-form"
			onSubmit={(e) => {
				e.preventDefault()
				void submit()
			}}
		>
			<label htmlFor={nameId}>Name</label>
			<input
				id={nameId}
				type="text"
				maxLength={40}
				value={name}
				placeholder="z. B. Upload-Agent"
				onChange={(e) => setName(e.target.value)}
			/>
			<fieldset>
				<legend>Rechte</legend>
				{API_SCOPES.map((scope) => (
					<label key={scope} className="access-keys-right">
						<input
							type="checkbox"
							checked={scopes.includes(scope)}
							onChange={(e) =>
								setScopes(
									e.target.checked
										? API_SCOPES.filter((s) => s === scope || scopes.includes(s))
										: scopes.filter((s) => s !== scope),
								)
							}
						/>
						<span>
							<strong>{RIGHTS[scope].label}</strong>
							<span className="ui-setting-info">{RIGHTS[scope].line}</span>
						</span>
					</label>
				))}
			</fieldset>
			<label htmlFor={daysId}>Laufzeit</label>
			<select id={daysId} value={days} onChange={(e) => setDays(Number(e.target.value))}>
				{LIFETIMES.map((d) => (
					<option key={d} value={d}>
						{d} Tage
					</option>
				))}
			</select>
			{error && (
				<p className="access-keys-error" role="alert">
					{error}
				</p>
			)}
			<div className="access-keys-actions">
				<button
					type="submit"
					className="access-keys-btn"
					disabled={busy || name.trim() === '' || scopes.length === 0}
				>
					Erstellen
				</button>
				<button type="button" className="access-keys-btn" onClick={onCancel}>
					Abbrechen
				</button>
			</div>
		</form>
	)
}

function KeyRow({ k, onRevoked }: { k: ListedKey; onRevoked: () => void }) {
	const [asking, setAsking] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const revoke = async () => {
		setError(null)
		try {
			const res = await fetch(`/api/v1/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' })
			if (!res.ok && res.status !== 404) {
				setError(await errorOf(res))
				return
			}
			onRevoked()
		} catch {
			setError('Der Server ist nicht erreichbar.')
		}
	}

	const state =
		k.status === 'void'
			? ' · Konto nicht mehr gültig'
			: k.status === 'expired'
				? ' · abgelaufen'
				: ''
	return (
		<li className={`access-keys-row access-keys-${k.status}`}>
			<div>
				<strong>{k.name}</strong>
				{!k.mine && (
					<span className="ui-setting-info"> von {k.ownerName ?? 'gelöschtem Konto'}</span>
				)}
			</div>
			<div className="ui-setting-info">{k.scopes.map((s) => RIGHTS[s].label).join(', ')}</div>
			<div className="ui-setting-info">
				Erstellt {date(k.createdAt)} ·{' '}
				{k.lastUsedAt ? `zuletzt benutzt ${date(k.lastUsedAt)}` : 'noch nie benutzt'} · läuft ab{' '}
				{date(k.expiresAt)}
				{state}
			</div>
			{asking ? (
				<div className="access-keys-actions">
					<span>Wirklich widerrufen?</span>
					<button
						type="button"
						className="access-keys-btn access-keys-danger"
						onClick={() => void revoke()}
					>
						Ja, widerrufen
					</button>
					<button type="button" className="access-keys-btn" onClick={() => setAsking(false)}>
						Abbrechen
					</button>
				</div>
			) : (
				<div className="access-keys-actions">
					<button type="button" className="access-keys-btn" onClick={() => setAsking(true)}>
						Widerrufen
					</button>
				</div>
			)}
			{error && (
				<p className="access-keys-error" role="alert">
					{error}
				</p>
			)}
		</li>
	)
}

/**
 * Section „Zugangsschlüssel für Agenten“ of the settings dialog, for trainers only (the dialog decides; the server
 * checks the role again). Lists the keys without secrets, creates keys (shown once) and revokes them.
 */
export function AccessKeys() {
	const [keys, setKeys] = useState<ListedKey[] | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [creating, setCreating] = useState(false)
	// The new key, only while its view is open: dropped on „Fertig“ and gone when the dialog closes
	const [secret, setSecret] = useState<string | null>(null)
	const alive = useRef(true)
	useEffect(() => {
		alive.current = true
		return () => {
			alive.current = false
		}
	}, [])

	const load = useCallback(async () => {
		try {
			const res = await fetch('/api/v1/keys', { cache: 'no-store' })
			if (!res.ok) throw new Error(await errorOf(res))
			const body = (await res.json()) as { keys: ListedKey[] }
			if (alive.current) {
				setKeys(body.keys)
				setError(null)
			}
		} catch (err) {
			if (alive.current) setError(err instanceof Error ? err.message : 'Laden fehlgeschlagen.')
		}
	}, [])
	useEffect(() => {
		void load()
	}, [load])

	return (
		<section data-settings-access-keys="">
			<h3 className="ui-dialog-heading">Zugangsschlüssel für Agenten</h3>
			<p className="ui-setting-info">
				Ein Schlüssel lässt ein Programm oder einen Coding-Agenten in deinem Namen arbeiten, aber
				nur mit den Rechten, die du ihm gibst. Du kannst ihn jederzeit widerrufen.
			</p>
			{error && (
				<p className="access-keys-error" role="alert">
					{error}
				</p>
			)}
			{secret !== null ? (
				<ShownOnce
					secret={secret}
					onDone={() => {
						setSecret(null)
						void load()
					}}
				/>
			) : creating ? (
				<CreateForm
					onCancel={() => setCreating(false)}
					onCreated={(created) => {
						setCreating(false)
						setSecret(created)
					}}
				/>
			) : (
				<div className="access-keys-actions">
					<button type="button" className="access-keys-btn" onClick={() => setCreating(true)}>
						Neuen Schlüssel erstellen
					</button>
				</div>
			)}
			{keys !== null && keys.length === 0 && secret === null && (
				<p className="ui-setting-info">Noch keine Schlüssel.</p>
			)}
			{keys !== null && keys.length > 0 && (
				<ul className="access-keys-list">
					{keys.map((k) => (
						<KeyRow key={k.id} k={k} onRevoked={() => void load()} />
					))}
				</ul>
			)}
		</section>
	)
}
