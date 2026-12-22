import { t } from '../i18n'
import { useState, useEffect, useCallback } from 'react'
import { isTrainer, isStaff } from '../auth'
import { standardModul } from '../board/content/modul'
import { fehlerAusAntwort, kursName, kursOptionen, resetAdresse } from './kurs-module'

interface User {
	email: string
	name: string
	role: 'trainer' | 'freelancer' | 'teilnehmer'
	courseId: string
	modul?: string
	createdAt: string
}

interface AdminPanelProps {
	/** Gesteuert (Board-Menü): Panel offen; ohne Angabe eigener Knopf unten rechts */
	open?: boolean
	onOpenChange?: (open: boolean) => void
	/** Das offene Board (Raum, Modul, Name): Trainer können es hier zurücksetzen */
	board?: {
		courseId: string
		modul: string
		name: string
		/** Kurs-Board und Vorlage lassen sich nicht zurücksetzen (Server: 409); ohne Angabe wie `raum` */
		art?: 'raum' | 'vorlage' | 'kurs-board'
	}
}

/** Antwort mit !res.ok; message ist für die Anzeige im Panel gedacht */
class ApiFehler extends Error {
	readonly status: number
	constructor(status: number, message: string) {
		super(message)
		this.status = status
	}
}

const NEU_ANMELDEN = t(
	'Your session has expired or ended. Please sign in again with your invite link.',
	'Sitzung abgelaufen oder beendet. Bitte über den Einladungslink neu anmelden.',
)

/**
 * fetch mit Prüfung von res.ok: liefert den JSON-Körper oder wirft ApiFehler mit deutscher Meldung
 * (401: neu anmelden; sonst Fehlertext des Servers; ohne Text Statuscode mit kurzem Satz).
 * Netzfehler wirft fetch selbst.
 */
async function api<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init)
	const data: unknown = await res.json().catch(() => null)
	if (res.ok) return data as T
	const text = (data as { error?: unknown } | null)?.error
	if (res.status === 401) throw new ApiFehler(401, NEU_ANMELDEN)
	if (typeof text === 'string' && text.trim()) throw new ApiFehler(res.status, text)
	throw new ApiFehler(
		res.status,
		res.status >= 500
			? t(
					`Server error (status ${res.status}). Please try again later.`,
					`Serverfehler (Status ${res.status}). Bitte später noch einmal versuchen.`,
				)
			: t(`Request refused (status ${res.status}).`, `Anfrage abgelehnt (Status ${res.status}).`),
	)
}

/** Meldung zu einem gefangenen Fehler: die aus api(), sonst (Netzfehler) der Ersatztext */
function fehlerText(err: unknown, ersatz: string): string {
	return err instanceof ApiFehler ? err.message : ersatz
}

export function AdminPanel({ open: controlledOpen, onOpenChange, board }: AdminPanelProps = {}) {
	const [openState, setOpenState] = useState(false)
	const controlled = controlledOpen !== undefined
	const open = controlled ? controlledOpen : openState
	const setOpen = (next: boolean) => {
		if (!controlled) setOpenState(next)
		onOpenChange?.(next)
	}
	const [users, setUsers] = useState<User[]>([])
	const [loading, setLoading] = useState(false)
	const [error, setError] = useState('')

	// Add user form
	const [newEmail, setNewEmail] = useState('')
	const [newName, setNewName] = useState('')
	const [newRole, setNewRole] = useState<User['role']>('teilnehmer')
	const [newCourseId, setNewCourseId] = useState('000')
	const [newModul, setNewModul] = useState(standardModul)

	// Invite link display
	const [inviteLink, setInviteLink] = useState('')

	// Mode toggle
	const [mode, setMode] = useState<'single' | 'batch'>('single')

	// Batch mode
	const [batchEmails, setBatchEmails] = useState('')
	const [batchNames, setBatchNames] = useState('')
	const [batchRole, setBatchRole] = useState<User['role']>('teilnehmer')
	const [batchCourseId, setBatchCourseId] = useState('000')
	const [batchModul, setBatchModul] = useState(standardModul)
	const [batchResults, setBatchResults] = useState<
		Array<{ name: string; email: string; link: string; error?: string }>
	>([])

	// Copy feedback
	const [copiedId, setCopiedId] = useState<string | null>(null)

	// Reset des offenen Boards: Ergebnis (Meldung) und laufend
	const [resetMeldung, setResetMeldung] = useState('')
	const [resetLaeuft, setResetLaeuft] = useState(false)

	const staff = isStaff()
	const canInvite = isTrainer()

	const fetchUsers = useCallback(async () => {
		setLoading(true)
		setError('')
		try {
			const data = await api<{ users: User[] }>('/auth/users')
			setUsers(data.users)
		} catch (err) {
			setError(
				fehlerText(
					err,
					t('Could not load the list of people', 'Nutzer konnten nicht geladen werden'),
				),
			)
		} finally {
			setLoading(false)
		}
	}, [])

	// Nicht-Staff: kein Laden (das Panel rendert für sie nichts, siehe unten)
	useEffect(() => {
		if (open && staff) fetchUsers()
	}, [open, staff, fetchUsers])

	const handleAddUser = async (e: React.FormEvent) => {
		e.preventDefault()
		if (!newEmail.trim() || !newName.trim()) return
		setError('')
		setInviteLink('')

		try {
			const data = await api<{ user: User; inviteUrl: string }>('/auth/users', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					email: newEmail.trim(),
					name: newName.trim(),
					role: newRole,
					courseId: newCourseId,
					modul: newModul,
				}),
			})

			const base = `${window.location.protocol}//${window.location.host}`
			const fullUrl = `${base}${data.inviteUrl}`
			setInviteLink(fullUrl)
			setNewEmail('')
			setNewName('')
			setNewRole('teilnehmer')
			fetchUsers()
		} catch (err) {
			setError(fehlerText(err, t('Could not add this person', 'Fehler beim Anlegen')))
		}
	}

	const handleBatchInvite = async (e: React.FormEvent) => {
		e.preventDefault()
		setError('')
		setBatchResults([])

		const emails = batchEmails
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean)
		const names = batchNames
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean)

		if (emails.length === 0 || names.length === 0) {
			setError(
				t(
					'Enter emails and names (separated by commas)',
					'E-Mails und Namen eingeben (kommagetrennt)',
				),
			)
			return
		}
		if (emails.length !== names.length) {
			setError(
				t(
					`The numbers do not match: ${emails.length} ${emails.length === 1 ? 'email' : 'emails'}, ${names.length} ${names.length === 1 ? 'name' : 'names'}`,
					`Anzahl stimmt nicht überein: ${emails.length} E-Mails, ${names.length} Namen`,
				),
			)
			return
		}

		const base = `${window.location.protocol}//${window.location.host}`
		const results: typeof batchResults = []

		for (let i = 0; i < emails.length; i++) {
			try {
				const data = await api<{ inviteUrl: string }>('/auth/users', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						email: emails[i],
						name: names[i],
						role: batchRole,
						courseId: batchCourseId,
						modul: batchModul,
					}),
				})
				results.push({ name: names[i], email: emails[i], link: `${base}${data.inviteUrl}` })
			} catch (err) {
				const error = fehlerText(err, t('Network error', 'Netzwerkfehler'))
				results.push({ name: names[i], email: emails[i], link: '', error })
			}
		}

		setBatchResults(results)
		setBatchEmails('')
		setBatchNames('')
		fetchUsers()
	}

	const copyAllLinks = (
		results: Array<{ name: string; email: string; link: string; error?: string }>,
		id: string,
	) => {
		const text = results
			.filter((r) => r.link)
			.map((r) => `${r.name}: ${r.link}`)
			.join('\n')
		copyLink(text, id)
	}

	/** Setzt das offene Board zurück (neue Generation, nur Trainer); andere Boards des Raums bleiben. */
	const handleBoardReset = async () => {
		if (!board) return
		if (
			!confirm(
				t(
					`Reset the board “${board.name}” in room ${board.courseId}? All notes, drawings and images on this board disappear for everyone (an archive stays on the server).`,
					`Board „${board.name}“ in Raum ${board.courseId} zurücksetzen? Alle Notizen, Zeichnungen und Bilder dieses Boards verschwinden für alle (ein Archiv bleibt auf dem Server).`,
				),
			)
		) {
			return
		}
		setResetLaeuft(true)
		setResetMeldung('')
		try {
			const res = await fetch(resetAdresse(board.courseId, board.modul), { method: 'POST' })
			if (!res.ok) {
				setError(await fehlerAusAntwort(res, t('Reset failed', 'Zurücksetzen fehlgeschlagen')))
				return
			}
			setError('')
			setResetMeldung(t(`Board “${board.name}” was reset.`, `Board „${board.name}“ zurückgesetzt.`))
		} catch {
			setError(t('Reset failed', 'Zurücksetzen fehlgeschlagen'))
		} finally {
			setResetLaeuft(false)
		}
	}

	const handleDelete = async (email: string) => {
		if (!confirm(t(`Remove "${email}"?`, `"${email}" wirklich entfernen?`))) return
		try {
			await api(`/auth/users/${encodeURIComponent(email)}`, { method: 'DELETE' })
			fetchUsers()
		} catch (err) {
			setError(fehlerText(err, t('Could not remove this person', 'Fehler beim Löschen')))
		}
	}

	const handleReissue = async (email: string) => {
		if (
			!confirm(
				t(
					`Create a new link for "${email}"? The old link and all sessions end at once.`,
					`Neuen Link für "${email}" ausstellen? Alter Link und Sitzungen enden sofort.`,
				),
			)
		)
			return
		setError('')
		setInviteLink('')
		try {
			const data = await api<{ inviteUrl: string }>(
				`/auth/users/${encodeURIComponent(email)}/invite`,
				{ method: 'POST' },
			)
			setMode('single')
			setInviteLink(`${window.location.protocol}//${window.location.host}${data.inviteUrl}`)
		} catch (err) {
			setError(fehlerText(err, t('Could not create the link', 'Fehler beim Ausstellen')))
		}
	}

	const handleCourseChange = async (email: string, courseId: string) => {
		try {
			await api(`/auth/users/${encodeURIComponent(email)}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ courseId }),
			})
			setError('')
			fetchUsers()
		} catch (err) {
			setError(fehlerText(err, t('Could not save the change', 'Fehler beim Ändern')))
		}
	}

	const handleRoleChange = async (email: string, role: User['role']) => {
		try {
			await api(`/auth/users/${encodeURIComponent(email)}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ role }),
			})
			fetchUsers()
		} catch (err) {
			setError(fehlerText(err, t('Could not save the change', 'Fehler beim Ändern')))
		}
	}

	const copyLink = async (text: string, id: string) => {
		try {
			if (navigator.clipboard && window.isSecureContext) {
				await navigator.clipboard.writeText(text)
			} else {
				const textarea = document.createElement('textarea')
				textarea.value = text
				textarea.style.position = 'fixed'
				textarea.style.opacity = '0'
				document.body.appendChild(textarea)
				textarea.select()
				document.execCommand('copy')
				document.body.removeChild(textarea)
			}
			setCopiedId(id)
			setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500)
		} catch {
			// fallback already attempted
		}
	}

	if (!staff) return null

	if (!open) {
		if (controlled) return null
		return (
			<button
				onClick={() => setOpen(true)}
				style={fabStyle}
				title={t('People and access', 'Nutzerverwaltung')}
			>
				👥
			</button>
		)
	}

	return (
		<div style={panelStyle}>
			{/* Header */}
			<div style={headerStyle}>
				<span style={{ fontSize: 15, fontWeight: 700 }}>
					{t('People and access', 'Nutzerverwaltung')}
				</span>
				<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
					<button onClick={() => setOpen(false)} style={closeBtnStyle}>
						×
					</button>
				</div>
			</div>

			<div style={bodyStyle}>
				{/* Offenes Board zurücksetzen — nur Trainer */}
				{canInvite && board && (
					<div
						style={{
							display: 'flex',
							alignItems: 'center',
							justifyContent: 'space-between',
							gap: 8,
							marginBottom: 10,
							fontSize: 12,
							color: 'var(--ui-muted)',
						}}
					>
						<span>
							Board <strong style={{ color: 'var(--ui-text)' }}>{board.name}</strong> ·{' '}
							{t('Room', 'Raum')} {board.courseId}
						</span>
						{board.art && board.art !== 'raum' ? (
							<span data-board-reset-hinweis="" style={{ textAlign: 'right' }}>
								{board.art === 'vorlage'
									? t(
											'You cannot reset the template. It is kept permanently.',
											'Die Vorlage lässt sich nicht zurücksetzen. Sie bleibt dauerhaft erhalten.',
										)
									: t(
											'You cannot reset course boards. They are kept permanently.',
											'Kurs-Boards lassen sich nicht zurücksetzen. Sie bleiben dauerhaft erhalten.',
										)}
							</span>
						) : (
							<button
								onClick={handleBoardReset}
								disabled={resetLaeuft}
								data-board-reset=""
								style={{
									...deleteBtnStyle,
									fontSize: 12,
									fontWeight: 700,
									padding: '4px 8px',
									border: '1px solid currentColor',
									borderRadius: 6,
									whiteSpace: 'nowrap',
									fontFamily: 'var(--board-font)',
								}}
								title={t(
									'Start this board again, empty. Other boards of the room stay.',
									'Neue, leere Generation dieses Boards; andere Boards des Raums bleiben',
								)}
							>
								{resetLaeuft
									? t('Resetting …', 'Setze zurück …')
									: t('Reset board', 'Board zurücksetzen')}
							</button>
						)}
					</div>
				)}
				{resetMeldung && (
					<div style={{ ...inviteBoxStyle, marginBottom: 10, fontSize: 12 }}>{resetMeldung}</div>
				)}

				{/* Tab Toggle — only for trainers */}
				{canInvite && (
					<div style={{ display: 'flex', gap: 0, marginBottom: 10 }}>
						<button
							onClick={() => {
								setMode('single')
								setBatchResults([])
							}}
							style={{
								...tabStyle,
								borderRadius: '10px 0 0 10px',
								...(mode === 'single' ? tabActiveStyle : {}),
							}}
						>
							{t('One person', 'Einzeln')}
						</button>
						<button
							onClick={() => {
								setMode('batch')
								setInviteLink('')
							}}
							style={{
								...tabStyle,
								borderRadius: '0 10px 10px 0',
								...(mode === 'batch' ? tabActiveStyle : {}),
							}}
						>
							{t('Several people', 'Batch')}
						</button>
					</div>
				)}

				{!canInvite ? null : mode === 'single' ? (
					<>
						{/* Single User Form */}
						<form onSubmit={handleAddUser} style={formStyle}>
							<input
								placeholder={t('Email', 'E-Mail')}
								value={newEmail}
								onChange={(e) => setNewEmail(e.target.value)}
								style={inputStyle}
								type="email"
								required
							/>
							<input
								placeholder="Name"
								value={newName}
								onChange={(e) => setNewName(e.target.value)}
								style={inputStyle}
								required
							/>
							<select
								value={newModul}
								onChange={(e) => setNewModul(e.target.value)}
								style={inputStyle}
								title={t(
									'Course of this person: decides which board of the room they see',
									'Kurs dieses Nutzers: bestimmt, welches Board des Raums er sieht',
								)}
							>
								{kursOptionen().map((k) => (
									<option key={k.id} value={k.id}>
										{k.name}
									</option>
								))}
							</select>
							<div style={{ display: 'flex', gap: 6 }}>
								<select
									value={newRole}
									onChange={(e) => setNewRole(e.target.value as User['role'])}
									style={{ ...inputStyle, flex: 1 }}
								>
									<option value="teilnehmer">{t('Participant', 'Teilnehmer')}</option>
									<option value="freelancer">Freelancer</option>
									<option value="trainer">Trainer</option>
								</select>
								<input
									placeholder="000"
									value={newCourseId}
									onChange={(e) => {
										const v = e.target.value.replace(/\D/g, '').slice(0, 3)
										if (v === '' || parseInt(v) <= 10) setNewCourseId(v)
									}}
									onBlur={(e) => {
										if (e.target.value) setNewCourseId(e.target.value.padStart(3, '0'))
									}}
									style={{ ...inputStyle, width: 64, textAlign: 'center', fontWeight: 700 }}
									title={t('Group number (000–010)', 'Kurs-ID (000–010)')}
								/>
								<button type="submit" style={addBtnStyle}>
									{t('+ Invite', '+ Einladen')}
								</button>
							</div>
						</form>

						{inviteLink && (
							<div style={inviteBoxStyle}>
								<div
									style={{
										fontSize: 11,
										fontWeight: 700,
										color: 'var(--ui-accent-text)',
										marginBottom: 4,
									}}
								>
									{t('Invite link created:', 'Einladungslink erstellt:')}
								</div>
								<div style={{ display: 'flex', gap: 4 }}>
									<input
										value={inviteLink}
										readOnly
										style={{ ...inputStyle, flex: 1, fontSize: 11 }}
										onClick={(e) => (e.target as HTMLInputElement).select()}
									/>
									<button
										onClick={() => copyLink(inviteLink, 'single')}
										style={{
											...copyBtnStyle,
											background: copiedId === 'single' ? '#e8f2ec' : 'var(--ui-hover)',
											transition: 'background 0.2s',
										}}
										title={t('Copy', 'Kopieren')}
									>
										{copiedId === 'single' ? '✅' : '📋'}
									</button>
								</div>
								<div style={{ fontSize: 10, color: 'var(--ui-muted)', marginTop: 4 }}>
									{t(
										'Send the link to this person. One click signs them in.',
										'Link an den Nutzer senden — einmaliger Klick loggt ein.',
									)}
								</div>
							</div>
						)}
					</>
				) : (
					<>
						{/* Batch Form */}
						<form onSubmit={handleBatchInvite} style={formStyle}>
							<textarea
								placeholder={t(
									'Emails (separated by commas)\ne.g. anna@company.com, ben@company.com, clara@company.com',
									'E-Mails (kommagetrennt)\nz.B. anna@firma.de, ben@firma.de, clara@firma.de',
								)}
								value={batchEmails}
								onChange={(e) => setBatchEmails(e.target.value)}
								style={{ ...inputStyle, minHeight: 56, resize: 'vertical' }}
								required
							/>
							<textarea
								placeholder={t(
									'Names (separated by commas, same order)\ne.g. Anna Miller, Ben Smith, Clara Weber',
									'Namen (kommagetrennt, gleiche Reihenfolge)\nz.B. Anna Müller, Ben Schmidt, Clara Weber',
								)}
								value={batchNames}
								onChange={(e) => setBatchNames(e.target.value)}
								style={{ ...inputStyle, minHeight: 56, resize: 'vertical' }}
								required
							/>
							<select
								value={batchModul}
								onChange={(e) => setBatchModul(e.target.value)}
								style={inputStyle}
								title={t(
									'Course of this person: decides which board of the room they see',
									'Kurs dieses Nutzers: bestimmt, welches Board des Raums er sieht',
								)}
							>
								{kursOptionen().map((k) => (
									<option key={k.id} value={k.id}>
										{k.name}
									</option>
								))}
							</select>
							<div style={{ display: 'flex', gap: 6 }}>
								<select
									value={batchRole}
									onChange={(e) => setBatchRole(e.target.value as User['role'])}
									style={{ ...inputStyle, flex: 1 }}
								>
									<option value="teilnehmer">{t('Participant', 'Teilnehmer')}</option>
									<option value="freelancer">Freelancer</option>
									<option value="trainer">Trainer</option>
								</select>
								<input
									placeholder="000"
									value={batchCourseId}
									onChange={(e) => {
										const v = e.target.value.replace(/\D/g, '').slice(0, 3)
										if (v === '' || parseInt(v) <= 10) setBatchCourseId(v)
									}}
									onBlur={(e) => {
										if (e.target.value) setBatchCourseId(e.target.value.padStart(3, '0'))
									}}
									style={{ ...inputStyle, width: 64, textAlign: 'center', fontWeight: 700 }}
									title={t('Group number (000–010)', 'Kurs-ID (000–010)')}
								/>
								<button type="submit" style={addBtnStyle}>
									{t('Invite all', 'Alle einladen')}
								</button>
							</div>
						</form>

						{batchResults.length > 0 && (
							<div style={inviteBoxStyle}>
								<div
									style={{
										display: 'flex',
										justifyContent: 'space-between',
										alignItems: 'center',
										marginBottom: 6,
									}}
								>
									<div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ui-accent-text)' }}>
										{t(
											`${batchResults.filter((r) => r.link).length}/${batchResults.length} created`,
											`${batchResults.filter((r) => r.link).length}/${batchResults.length} erstellt`,
										)}
									</div>
									<button
										onClick={() => copyAllLinks(batchResults, 'batch-all')}
										style={{
											...copyBtnStyle,
											background: copiedId === 'batch-all' ? '#e8f2ec' : 'var(--ui-hover)',
											transition: 'background 0.2s',
										}}
										title={t('Copy all links', 'Alle Links kopieren')}
									>
										{copiedId === 'batch-all'
											? t('✅ Copied', '✅ Kopiert')
											: t('📋 Copy all', '📋 Alle kopieren')}
									</button>
								</div>
								{batchResults.map((r, i) => (
									<div
										key={i}
										style={{
											fontSize: 11,
											padding: '4px 0',
											borderBottom: '1px solid var(--ui-line)',
										}}
									>
										<span style={{ fontWeight: 600 }}>{r.name}</span>
										{r.error ? (
											<span style={{ color: 'var(--ui-danger)', marginLeft: 6 }}>{r.error}</span>
										) : (
											<div style={{ display: 'flex', gap: 4, marginTop: 2 }}>
												<input
													value={r.link}
													readOnly
													style={{ ...inputStyle, flex: 1, fontSize: 10, padding: '4px 6px' }}
													onClick={(e) => (e.target as HTMLInputElement).select()}
												/>
												<button
													onClick={() => copyLink(r.link, `batch-${i}`)}
													style={{
														...copyBtnStyle,
														padding: '3px 6px',
														fontSize: 12,
														background: copiedId === `batch-${i}` ? '#e8f2ec' : 'var(--ui-hover)',
														transition: 'background 0.2s',
													}}
												>
													{copiedId === `batch-${i}` ? '✅' : '📋'}
												</button>
											</div>
										)}
									</div>
								))}
							</div>
						)}
					</>
				)}

				{error && <div style={errorStyle}>{error}</div>}

				{/* User List grouped by courseId — horizontal columns */}
				<>
					<div
						style={{
							fontSize: 12,
							fontWeight: 700,
							color: 'var(--ui-text)',
							marginTop: 12,
							marginBottom: 6,
						}}
					>
						{loading
							? t('Loading...', 'Laden...')
							: t(
									`${users.length} ${users.length === 1 ? 'person' : 'people'}`,
									`${users.length} Nutzer`,
								)}
					</div>

					<div style={{ display: 'flex', gap: 10, overflowX: 'auto', flex: 1, minHeight: 0 }}>
						{Object.entries(
							users.reduce<Record<string, User[]>>((groups, u) => {
								const key = u.courseId || '000'
								if (!groups[key]) groups[key] = []
								groups[key].push(u)
								return groups
							}, {}),
						)
							.sort(([a], [b]) => a.localeCompare(b))
							.map(([courseId, courseUsers]) => (
								<div
									key={courseId}
									style={{
										minWidth: 220,
										maxWidth: 260,
										flex: '0 0 auto',
										background: 'var(--board-light)',
										borderRadius: 10,
										border: '1px solid var(--ui-line)',
										display: 'flex',
										flexDirection: 'column',
										overflow: 'hidden',
									}}
								>
									<div
										style={{
											...courseGroupHeaderStyle,
											position: 'sticky',
											top: 0,
											background: 'var(--ui-selected-bg)',
											padding: '8px 10px',
											margin: 0,
											borderBottom: '1px solid var(--ui-line)',
											borderRadius: '10px 10px 0 0',
										}}
									>
										{t('Group', 'Gruppe')} {courseId}
										<span style={{ fontWeight: 400, color: 'var(--ui-muted)', marginLeft: 6 }}>
											({courseUsers.length})
										</span>
									</div>
									<div
										style={{
											overflowY: 'auto',
											flex: 1,
											padding: 4,
											display: 'flex',
											flexDirection: 'column',
											gap: 3,
										}}
									>
										{courseUsers.map((u) => (
											<div
												key={u.email}
												style={{
													padding: '6px 8px',
													background: '#fff',
													borderRadius: 6,
													border: '1px solid var(--ui-line)',
												}}
											>
												<div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
													<div style={{ flex: 1, minWidth: 0 }}>
														<div
															style={{
																fontSize: 12,
																fontWeight: 600,
																color: 'var(--ui-text)',
																overflow: 'hidden',
																textOverflow: 'ellipsis',
																whiteSpace: 'nowrap',
															}}
														>
															{u.name}
														</div>
														<div
															style={{
																fontSize: 10,
																color: 'var(--ui-muted)',
																overflow: 'hidden',
																textOverflow: 'ellipsis',
																whiteSpace: 'nowrap',
															}}
														>
															{u.email}
														</div>
														<div
															style={{ fontSize: 10, color: 'var(--ui-muted)' }}
															title={t(
																'Course: decides which board of the room this person sees',
																'Kurs: bestimmt, welches Board des Raums der Nutzer sieht',
															)}
														>
															{kursName(u.modul)}
														</div>
													</div>
													{canInvite && (
														<button
															onClick={() => handleReissue(u.email)}
															style={{ ...deleteBtnStyle, fontSize: 12, padding: '0 2px' }}
															title={t('Create a new link', 'Neuen Link ausstellen')}
															aria-label={t('Create a new link', 'Neuen Link ausstellen')}
														>
															🔗
														</button>
													)}
													{canInvite && (
														<button
															onClick={() => handleDelete(u.email)}
															style={{ ...deleteBtnStyle, fontSize: 14, padding: '0 2px' }}
															title={t('Remove', 'Entfernen')}
														>
															×
														</button>
													)}
												</div>
												<div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
													<select
														value={u.courseId || '000'}
														onChange={(e) => handleCourseChange(u.email, e.target.value)}
														style={{ ...courseSelectStyle, flex: 1 }}
														title={t('Group number (000–010)', 'Kurs-ID (000–010)')}
													>
														{Array.from({ length: 11 }, (_, i) => String(i).padStart(3, '0')).map(
															(id) => (
																<option key={id} value={id}>
																	{id}
																</option>
															),
														)}
													</select>
													{canInvite ? (
														<select
															value={u.role}
															onChange={(e) =>
																handleRoleChange(u.email, e.target.value as User['role'])
															}
															style={roleSelectStyle}
														>
															<option value="teilnehmer">{t('Participant', 'TN')}</option>
															<option value="freelancer">{t('Freelancer', 'FL')}</option>
															<option value="trainer">{t('Trainer', 'TR')}</option>
														</select>
													) : (
														<span
															style={{ fontSize: 10, color: 'var(--ui-muted)', padding: '4px 6px' }}
														>
															{u.role === 'trainer'
																? t('Trainer', 'TR')
																: u.role === 'freelancer'
																	? t('Freelancer', 'FL')
																	: t('Participant', 'TN')}
														</span>
													)}
												</div>
											</div>
										))}
									</div>
								</div>
							))}
					</div>
				</>
			</div>
		</div>
	)
}

// --- Styles ---

const fabStyle: React.CSSProperties = {
	position: 'absolute',
	bottom: 148,
	right: 16,
	width: 44,
	height: 44,
	borderRadius: '50%',
	background: 'var(--ui-brand)',
	color: 'var(--ui-on-brand)',
	border: 'none',
	fontSize: 20,
	cursor: 'pointer',
	zIndex: 1000,
	boxShadow: 'var(--ui-shadow)',
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'center',
}

const panelStyle: React.CSSProperties = {
	position: 'absolute',
	top: 60,
	bottom: 16,
	right: 16,
	width: 'fit-content',
	minWidth: 420,
	maxWidth: 'calc(100vw - 32px)',
	background: '#fff',
	borderRadius: 'var(--ui-radius-l)',
	boxShadow: 'var(--ui-shadow-high)',
	zIndex: 1000,
	display: 'flex',
	flexDirection: 'column',
	overflow: 'hidden',
	fontFamily: 'var(--board-font)',
}

const headerStyle: React.CSSProperties = {
	background: 'var(--ui-panel)',
	boxShadow: 'inset 0 -1px 0 var(--ui-line)',
	padding: '12px 16px',
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'space-between',
	color: 'var(--ui-text)',
}

const closeBtnStyle: React.CSSProperties = {
	background: 'none',
	border: 'none',
	color: 'var(--ui-text)',
	fontSize: 22,
	cursor: 'pointer',
	lineHeight: 1,
}

const bodyStyle: React.CSSProperties = {
	padding: 14,
	overflowY: 'auto',
	flex: 1,
}

const formStyle: React.CSSProperties = {
	display: 'flex',
	flexDirection: 'column',
	gap: 6,
	paddingBottom: 12,
	borderBottom: '1px solid var(--ui-line)',
}

const inputStyle: React.CSSProperties = {
	padding: '8px 10px',
	border: '1px solid var(--ui-line-strong)',
	borderRadius: 10,
	fontSize: 13,
	fontFamily: 'var(--board-font)',
	outline: 'none',
}

const addBtnStyle: React.CSSProperties = {
	background: 'var(--ui-brand)',
	color: 'var(--ui-on-brand)',
	border: 'none',
	padding: '8px 14px',
	borderRadius: 10,
	fontSize: 12,
	fontWeight: 700,
	cursor: 'pointer',
	whiteSpace: 'nowrap',
	fontFamily: 'var(--board-font)',
}

const inviteBoxStyle: React.CSSProperties = {
	background: 'var(--ui-selected-bg)',
	border: '1px solid var(--board-teal)',
	borderRadius: 10,
	padding: 10,
	marginTop: 8,
}

const copyBtnStyle: React.CSSProperties = {
	background: 'var(--ui-hover)',
	border: '1px solid var(--ui-line-strong)',
	borderRadius: 6,
	padding: '6px 8px',
	cursor: 'pointer',
	fontSize: 14,
}

const errorStyle: React.CSSProperties = {
	background: '#f9eaea',
	color: 'var(--ui-danger)',
	padding: '8px 10px',
	borderRadius: 10,
	fontSize: 12,
	marginTop: 8,
}

const roleSelectStyle: React.CSSProperties = {
	padding: '4px 6px',
	border: '1px solid var(--ui-line-strong)',
	borderRadius: 6,
	fontSize: 11,
	fontFamily: 'var(--board-font)',
	background: '#fff',
}

const tabStyle: React.CSSProperties = {
	flex: 1,
	padding: '7px 0',
	border: '1px solid var(--ui-line-strong)',
	background: 'var(--ui-panel)',
	color: 'var(--ui-muted)',
	fontSize: 12,
	fontWeight: 600,
	cursor: 'pointer',
	fontFamily: 'var(--board-font)',
	transition: 'all 0.15s',
}

const tabActiveStyle: React.CSSProperties = {
	background: 'var(--ui-selected-bg)',
	color: 'var(--ui-selected-fg)',
	border: '1px solid var(--ui-selected-fg)',
}

const courseGroupHeaderStyle: React.CSSProperties = {
	fontSize: 11,
	fontWeight: 700,
	color: 'var(--ui-accent-text)',
	textTransform: 'uppercase',
	letterSpacing: 1,
	padding: '8px 0 4px',
	borderBottom: '1px solid var(--ui-line)',
	marginBottom: 4,
}

const courseSelectStyle: React.CSSProperties = {
	padding: '4px 6px',
	border: '1px solid var(--ui-line-strong)',
	borderRadius: 6,
	fontSize: 11,
	fontWeight: 700,
	fontFamily: 'var(--board-font)',
	background: '#fff',
	width: 52,
	textAlign: 'center',
}

const deleteBtnStyle: React.CSSProperties = {
	background: 'none',
	border: 'none',
	color: 'var(--ui-danger)',
	fontSize: 18,
	cursor: 'pointer',
	lineHeight: 1,
	padding: '2px 4px',
}
