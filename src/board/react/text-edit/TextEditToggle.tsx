import { t } from '../../../i18n'
import { useMemo, useSyncExternalStore } from 'react'
import { icon } from '../chrome/icons'
import type { TextEditController } from './controller'
import { ChangedTexts } from './ChangedTexts'

/** Pencil next to text lines, same 20 px grid and stroke as the other panel icons. */
export const TextEditIcon = () =>
	icon(
		<>
			<path d="M3 5 H12 M3 9 H8.5 M3 13 H7" />
			<path d="M16.2 8.4 L17.6 9.8 L11.8 15.6 L9.4 16.4 L10.2 14 Z" />
		</>,
	)

/**
 * Staff who may write the course document: switch „Folientext bearbeiten“ at the top right. While it is on, the text of
 * the shown slide can be edited (click on a text) and the popover lists the changed texts of the slide. Nothing is
 * rendered for everyone else, and nothing while the board has no course document.
 */
export function TextEditToggle({
	controller,
	frameId,
}: {
	controller: TextEditController | null
	/** shown slide; `null` = overview */
	frameId: string | null
}) {
	const version = useSyncExternalStore(
		controller?.subscribe ?? noSubscribe,
		controller?.getVersion ?? zero,
	)
	const mayEdit = (controller?.mayEdit && controller.betaOn) ?? false
	const on = controller?.editMode ?? false
	const list = useMemo(
		() => controller?.listFor(frameId) ?? null,
		// the version changes whenever the list can change
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[controller, frameId, version],
	)
	if (!controller || !mayEdit) return null
	const label = on
		? t('Stop editing slide text', 'Folientext bearbeiten beenden')
		: t('Edit slide text', 'Folientext bearbeiten')
	return (
		<span className="te-wrap" data-kurs-staff="">
			<button
				type="button"
				className="ui-btn te-toggle"
				data-text-edit-toggle=""
				aria-pressed={on}
				aria-label={label}
				title={
					on
						? label
						: t(
								'Edit slide text: change the text of the slide directly',
								'Folientext bearbeiten: Text der Folie direkt ändern',
							)
				}
				onClick={() => controller.setMode(!on)}
			>
				<TextEditIcon />
			</button>
			{on && <ChangedTexts controller={controller} frameId={frameId} list={list} />}
		</span>
	)
}

const noSubscribe = () => () => {}
const zero = () => 0
