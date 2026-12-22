import { t } from '../../../i18n'
import type { ChangedText, FrameTextList, TextEditController } from './controller'

/**
 * Popover under the edit switch: how to edit, and the list „Geänderte Texte auf dieser Folie“ with original and new text
 * and „Original wiederherstellen“; outdated entries (the original text changed with a new import) are listed as
 * „Veraltet“ and can only be removed.
 */
export function ChangedTexts({
	controller,
	frameId,
	list,
	inline = false,
}: {
	controller: TextEditController
	frameId: string | null
	list: FrameTextList | null
	/** in the settings dialog: no popover, no hint */
	inline?: boolean
}) {
	const changed = list?.changed ?? []
	const outdated = list?.outdated ?? []
	return (
		<div
			className={inline ? 'te-pop te-inline' : 'te-pop'}
			role="region"
			aria-label={t('Edit slide text', 'Folientext bearbeiten')}
			data-text-edit-list=""
		>
			{!inline &&
				(frameId === null ? (
					<p className="te-hint">
						{t('Open a slide to edit its text.', 'Öffne eine Folie, um ihren Text zu bearbeiten.')}
					</p>
				) : (
					<p className="te-hint">
						{t(
							'Click a text on the slide. Enter saves, Esc discards. Everyone sees the change.',
							'Klicke auf einen Text der Folie. Enter speichert, Esc verwirft. Alle sehen die Änderung.',
						)}
					</p>
				))}
			<h3 className="te-head">
				{t('Changed texts on this slide', 'Geänderte Texte auf dieser Folie')}
			</h3>
			{changed.length === 0 ? (
				<p className="te-none">
					{t('Nothing has changed on this slide.', 'Auf dieser Folie ist nichts geändert.')}
				</p>
			) : (
				<ul className="te-list">
					{changed.map((item) => (
						<Item
							key={item.key}
							item={item}
							action={t('Restore original', 'Original wiederherstellen')}
							onAction={() => controller.removeKey(item.key)}
						/>
					))}
				</ul>
			)}
			{outdated.length > 0 && (
				<>
					<h3 className="te-head">{t('Out of date', 'Veraltet')}</h3>
					<p className="te-none">
						{t(
							'The original text in these places has changed (new import). Your changes are not shown.',
							'Der Originaltext dieser Stellen hat sich geändert (neuer Import). Die Änderungen werden nicht angezeigt.',
						)}
					</p>
					<ul className="te-list">
						{outdated.map((item) => (
							<Item
								key={item.key}
								item={item}
								action={t('Remove', 'Entfernen')}
								onAction={() => controller.removeKey(item.key)}
							/>
						))}
					</ul>
				</>
			)}
		</div>
	)
}

function Item({
	item,
	action,
	onAction,
}: {
	item: ChangedText
	action: string
	onAction: () => void
}) {
	return (
		<li className="te-item" data-text-edit-item={item.index}>
			{item.original !== null && (
				<p className="te-orig">
					<span className="te-tag">{t('Original', 'Original')}</span>
					{item.original}
				</p>
			)}
			<p className="te-new">
				<span className="te-tag">{item.original !== null ? t('New', 'Neu') : 'Text'}</span>
				{item.current}
			</p>
			<button type="button" className="te-action" onClick={onAction}>
				{action}
			</button>
		</li>
	)
}
