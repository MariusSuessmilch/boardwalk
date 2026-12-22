import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { gruppenName, titelNenntGruppe } from '../layout'
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from './icons'
import { useDismiss } from './useDismiss'
import { t } from '../../../i18n'

export interface NavFrame {
	id: string
	titel: string
	gruppe: string
}

interface Props {
	frames: readonly NavFrame[]
	/** aktuelle Folie (Index), −1 = Übersicht */
	index: number
	prevIndex: number | null
	nextIndex: number | null
	/** Folien, die diese Person nicht ansteuern darf (Teilnehmer: ausgeblendet) */
	blocked: (i: number) => boolean
	/** Name des Boards für die Übersicht */
	pageName: string
	/** Anzeigenamen der Gruppen (Manifest `gruppenNamen`); ohne Angabe der Schlüssel der Gruppe */
	gruppenNamen?: Readonly<Record<string, string>>
	onGo: (i: number) => void
	/** Bühne (ich präsentiere): Bühnenleiste rechts in derselben Leiste (`buehne/BuehnenLeiste`) */
	buehne?: ReactNode
}

/**
 * Folien-Navigation unten mittig (wie Miros Präsentations-Steuerung): ← Titel mit Position → ; ein Klick auf den
 * Titel öffnet die Folienliste nach Gruppen (Tag 1 …) zum Springen. Pfeiltasten navigieren weiterhin. Auf der Bühne
 * steht rechts daneben die Bühnenleiste; ein Klick dort schließt die Folienliste wie ein Klick außerhalb.
 */
export function FrameNav({
	frames,
	index,
	prevIndex,
	nextIndex,
	blocked,
	pageName,
	gruppenNamen,
	onGo,
	buehne,
}: Props) {
	const [open, setOpen] = useState(false)
	const ref = useRef<HTMLDivElement>(null)
	const close = useCallback(() => setOpen(false), [])
	useDismiss(ref, open, close)

	useEffect(() => {
		if (!open) return
		const current = ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')
		current?.scrollIntoView?.({ block: 'center' })
	}, [open])

	const current = index >= 0 ? frames[index] : undefined
	const go = (i: number) => {
		setOpen(false)
		onGo(i)
	}

	const items: ReactNode[] = []
	let lastGroup: string | null = null
	frames.forEach((frame, i) => {
		if (blocked(i)) return
		if (frame.gruppe !== lastGroup) {
			lastGroup = frame.gruppe
			items.push(
				<div key={`g:${frame.gruppe}`} className="board-nav-group">
					{gruppenName(frame.gruppe, gruppenNamen)}
				</div>,
			)
		}
		items.push(
			<button
				key={frame.id}
				type="button"
				role="option"
				aria-selected={i === index}
				data-frame-index={i}
				onClick={() => go(i)}
			>
				<small>{i + 1}</small>
				{frame.titel}
			</button>,
		)
	})

	return (
		<nav
			className="board-nav ui-panel"
			aria-label={t('Slides', 'Folien')}
			data-buehne={buehne ? '' : undefined}
		>
			<div ref={ref} className="board-nav-folien">
				<button
					type="button"
					className="ui-btn"
					data-nav-prev=""
					aria-label={t('Back', 'Zurück')}
					title={t('Previous slide (←)', 'Vorherige Folie (←)')}
					disabled={prevIndex === null}
					onClick={() => prevIndex !== null && go(prevIndex)}
				>
					<ChevronLeftIcon />
				</button>
				<button
					type="button"
					className="board-nav-title"
					data-nav-title=""
					aria-haspopup="listbox"
					aria-expanded={open}
					title={t('Choose a slide', 'Folie wählen')}
					onClick={() => setOpen((v) => !v)}
				>
					{current ? (
						<>
							{/* Gruppe nur, wenn der Titel sie nicht schon nennt („Agenda Tag 1“) */}
							<small>
								{index + 1} / {frames.length}
								{!titelNenntGruppe(current.titel, current.gruppe, gruppenNamen) &&
									` · ${gruppenName(current.gruppe, gruppenNamen)}`}
							</small>
							<span>{current.titel}</span>
						</>
					) : (
						<>
							<small>
								{t(
									`${frames.length} ${frames.length === 1 ? 'slide' : 'slides'}`,
									`${frames.length} Folien`,
								)}
							</small>
							<span>{pageName}</span>
						</>
					)}
					<ChevronDownIcon />
				</button>
				<button
					type="button"
					className="ui-btn"
					data-nav-next=""
					aria-label={t('Next', 'Weiter')}
					title={t('Next slide (→)', 'Nächste Folie (→)')}
					disabled={nextIndex === null}
					onClick={() => nextIndex !== null && go(nextIndex)}
				>
					<ChevronRightIcon />
				</button>
				{open && (
					<div className="ui-menu board-nav-list" role="listbox" aria-label={t('Slides', 'Folien')}>
						{items}
					</div>
				)}
			</div>
			{buehne}
		</nav>
	)
}
