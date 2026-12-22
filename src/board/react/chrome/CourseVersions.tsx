import { useCallback, useEffect, useRef, useState } from 'react'
import { locale, t } from '../../../i18n'

/** What `GET /api/v1/courses` answers (server/board/course-upload-routes.ts, `courseView`). */
interface ListedCourse {
	id: string
	name: string
	source: 'builtin' | 'uploaded' | 'both'
	current: string | null
	/** Address of the manifest the board loads for this course now */
	manifestUrl?: string
	versions: { stand: string; at: string; by: string; deletable?: boolean }[]
}

const SOURCE: Record<ListedCourse['source'], string> = {
	builtin: t('built in', 'mitgeliefert'),
	uploaded: t('uploaded', 'hochgeladen'),
	both: t('built in and uploaded', 'mitgeliefert und hochgeladen'),
}

const when = (iso: string) =>
	new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

async function errorOf(res: Response): Promise<string> {
	try {
		const body = (await res.json()) as { error?: unknown; detail?: unknown }
		if (typeof body.detail === 'string') return body.detail
		if (typeof body.error === 'string') return body.error
	} catch {
		// no JSON body
	}
	return t(`Request failed (HTTP ${res.status})`, `Anfrage fehlgeschlagen (HTTP ${res.status})`)
}

/** Titles of the frames of a manifest; `null` when it cannot be read. */
async function frameTitles(url: string): Promise<Map<string, string> | null> {
	try {
		const res = await fetch(url, { cache: 'no-store' })
		if (!res.ok) return null
		const body = (await res.json()) as { frames?: { id?: unknown; titel?: unknown }[] }
		if (!Array.isArray(body.frames)) return null
		const titles = new Map<string, string>()
		for (const f of body.frames) {
			if (typeof f.id === 'string') titles.set(f.id, typeof f.titel === 'string' ? f.titel : f.id)
		}
		return titles
	} catch {
		return null
	}
}

/** One course: its source, the current version and every version with „Aktivieren“ and „Löschen“. */
function CourseRow({
	course,
	uploads,
	onChanged,
}: {
	course: ListedCourse
	uploads: boolean
	onChanged: () => void
}) {
	// the stand that waits for confirmation, or 'builtin' for the way back
	const [asking, setAsking] = useState<string | 'builtin' | null>(null)
	// titles of the slides the current version has and the one asked for lacks; `null` while unknown
	const [removed, setRemoved] = useState<string[] | null>(null)
	const [deleting, setDeleting] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const current = course.versions.find((v) => v.stand === course.current)

	const set = async (stand: string | null) => {
		setError(null)
		try {
			const res = await fetch(`/api/v1/courses/${course.id}/current`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ stand }),
			})
			if (!res.ok) {
				setError(await errorOf(res))
				return
			}
			setAsking(null)
			onChanged()
		} catch {
			setError(t('The server cannot be reached.', 'Der Server ist nicht erreichbar.'))
		}
	}

	const ask = (stand: string | 'builtin') => {
		setAsking(stand)
		setRemoved(null)
		const target =
			stand === 'builtin'
				? `/board-content/${course.id}/manifest.json`
				: `/board/inhalt/${stand}/manifest.json`
		void Promise.all([
			course.manifestUrl ? frameTitles(course.manifestUrl) : Promise.resolve(null),
			frameTitles(target),
		]).then(([now, next]) => {
			if (!now || !next) return
			setRemoved([...now].filter(([id]) => !next.has(id)).map(([, title]) => title))
		})
	}

	const remove = async (stand: string) => {
		setError(null)
		try {
			const res = await fetch(
				`/api/v1/courses/${course.id}/versions/${encodeURIComponent(stand)}`,
				{ method: 'DELETE' },
			)
			if (!res.ok) {
				setError(await errorOf(res))
				return
			}
			setDeleting(null)
			onChanged()
		} catch {
			setError(t('The server cannot be reached.', 'Der Server ist nicht erreichbar.'))
		}
	}

	const effect = (stand: string | 'builtin') => {
		const what =
			stand === 'builtin'
				? t('the built-in version', 'die mitgelieferte Fassung')
				: t(
						`the version from ${when(course.versions.find((v) => v.stand === stand)!.at)}`,
						`die Fassung vom ${when(course.versions.find((v) => v.stand === stand)!.at)}`,
					)
		return t(
			`The template and new course boards of “${course.name}” will then show ${what}. Existing course boards keep their slides. Open boards show the new version after reloading.`,
			`Die Vorlage und neue Kurs-Boards von „${course.name}“ zeigen danach ${what}. Bestehende Kurs-Boards behalten ihre Folien. Geöffnete Boards zeigen die neue Fassung nach dem Neuladen.`,
		)
	}

	/** The slides that the new version lacks, and what happens to work attached to them. */
	const lost = () =>
		removed === null
			? ''
			: removed.length > 0
				? t(
						`${removed.length === 1 ? 'This slide will' : 'These slides will'} no longer exist: ${removed.map((title) => `“${title}”`).join(', ')}. Notes and texts attached to ${removed.length === 1 ? 'it' : 'them'} stay behind without a slide (orphaned).`,
						`Diese Folien gibt es danach nicht mehr: ${removed.map((title) => `„${title}“`).join(', ')}. Notizen und Texte, die an ihnen hängen, bleiben ohne Folie zurück (verwaist).`,
					)
				: t(
						'All current slides will still be there.',
						'Alle bisherigen Folien gibt es auch danach.',
					)

	return (
		<li className="access-keys-item" data-course={course.id}>
			<div>
				<strong>{course.name}</strong>{' '}
				<span className="ui-setting-info">({SOURCE[course.source]})</span>
			</div>
			{course.source !== 'builtin' && (
				<div className="ui-setting-info" data-course-current="">
					{current
						? t(
								`Current: version from ${when(current.at)}`,
								`Aktuell: Fassung vom ${when(current.at)}`,
							)
						: course.source === 'both'
							? t('Current: the built-in version', 'Aktuell: die mitgelieferte Fassung')
							: t('No version active yet', 'Noch keine Fassung aktiv')}
				</div>
			)}
			{course.versions.length > 0 && (
				<ul className="access-keys-list">
					{[...course.versions].reverse().map((v) => (
						<li key={v.stand} className="access-keys-item" data-version={v.stand}>
							<span>
								{t(`Version from ${when(v.at)}`, `Fassung vom ${when(v.at)}`)}
								{v.stand === course.current && t(' (active)', ' (aktiv)')}
							</span>
							{v.stand !== course.current && (
								<div className="access-keys-actions">
									<button type="button" className="access-keys-btn" onClick={() => ask(v.stand)}>
										{t('Activate', 'Aktivieren')}
									</button>
									{uploads && v.deletable && (
										<button
											type="button"
											className="access-keys-btn"
											onClick={() => setDeleting(v.stand)}
										>
											{t('Delete', 'Löschen')}
										</button>
									)}
								</div>
							)}
							{deleting === v.stand && (
								<div className="access-keys-actions" data-version-confirm="">
									<span>
										{t(
											`The version from ${when(v.at)} will be deleted. This cannot be undone.`,
											`Die Fassung vom ${when(v.at)} wird gelöscht. Das lässt sich nicht rückgängig machen.`,
										)}
									</span>
									<button
										type="button"
										className="access-keys-btn access-keys-danger"
										onClick={() => void remove(v.stand)}
									>
										{t('Yes, delete', 'Ja, löschen')}
									</button>
									<button
										type="button"
										className="access-keys-btn"
										onClick={() => setDeleting(null)}
									>
										{t('Cancel', 'Abbrechen')}
									</button>
								</div>
							)}
						</li>
					))}
				</ul>
			)}
			{course.source === 'both' && course.current !== null && (
				<div className="access-keys-actions">
					<button type="button" className="access-keys-btn" onClick={() => ask('builtin')}>
						{t('Back to the built-in version', 'Zurück zur mitgelieferten Fassung')}
					</button>
				</div>
			)}
			{asking !== null && (
				<div className="access-keys-actions" data-course-confirm="">
					<span>
						{effect(asking)} {lost()}
					</span>
					<button
						type="button"
						className="access-keys-btn access-keys-danger"
						onClick={() => void set(asking === 'builtin' ? null : asking)}
					>
						{t('Yes, switch', 'Ja, umstellen')}
					</button>
					<button type="button" className="access-keys-btn" onClick={() => setAsking(null)}>
						{t('Cancel', 'Abbrechen')}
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
 * Section „Kurse“ of the settings dialog, for trainers: where each course comes from, which version is current, the
 * versions of an uploaded course with „Aktivieren“, and the way back to the shipped version. Nothing is uploaded here;
 * the push command does that (docs/agents/building-a-course.md).
 */
export function CourseVersions() {
	const [courses, setCourses] = useState<ListedCourse[] | null>(null)
	const [uploads, setUploads] = useState(true)
	const [error, setError] = useState<string | null>(null)
	const alive = useRef(true)
	useEffect(() => {
		alive.current = true
		return () => {
			alive.current = false
		}
	}, [])

	const load = useCallback(async () => {
		try {
			const res = await fetch('/api/v1/courses', { cache: 'no-store' })
			if (!res.ok) throw new Error(await errorOf(res))
			const body = (await res.json()) as { uploads?: boolean; courses?: ListedCourse[] }
			if (!Array.isArray(body.courses))
				throw new Error(
					t('Unexpected response from the server.', 'Unerwartete Antwort des Servers.'),
				)
			if (alive.current) {
				setCourses(body.courses)
				setUploads(body.uploads !== false)
				setError(null)
			}
		} catch (err) {
			if (alive.current)
				setError(err instanceof Error ? err.message : t('Loading failed.', 'Laden fehlgeschlagen.'))
		}
	}, [])
	useEffect(() => {
		void load()
	}, [load])

	return (
		<section data-settings-courses="">
			<h3 className="ui-dialog-heading">{t('Courses', 'Kurse')}</h3>
			<p className="ui-setting-info">
				{t(
					'Courses come with the server or are uploaded by an agent. Here you choose which uploaded version is used.',
					'Kurse kommen mit dem Server oder werden von einem Agenten hochgeladen. Hier wählst du, welche hochgeladene Fassung gilt.',
				)}
			</p>
			{!uploads && (
				<p className="ui-setting-info" data-uploads-off="">
					{t(
						'Uploading is turned off on this server (setting BOARD_UPLOADS). You can activate a version or go back to the built-in one, but you cannot delete anything.',
						'Hochladen ist auf diesem Server ausgeschaltet (Einstellung BOARD_UPLOADS). Du kannst eine Fassung aktivieren oder zur mitgelieferten zurückgehen, aber nichts löschen.',
					)}
				</p>
			)}
			{error && (
				<p className="access-keys-error" role="alert">
					{error}
				</p>
			)}
			{courses !== null && (
				<ul className="access-keys-list">
					{courses.map((c) => (
						<CourseRow key={c.id} course={c} uploads={uploads} onChanged={() => void load()} />
					))}
				</ul>
			)}
		</section>
	)
}
