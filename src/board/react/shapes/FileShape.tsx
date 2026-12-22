import { t } from '../../../i18n'
import { memo, type ReactNode } from 'react'
import { groesseText } from '../layout'
import { downloadDateiname, downloadUrl } from '../media/download'
import { safeAssetSrc } from '../media/embeds'
import { parseCsv, useTextVorschau } from '../media/preview'
import { shapeAttrs } from './attrs'
import { DownloadGlyph } from './DownloadKnopf'
import { useDruckModus } from './druck-modus'
import {
	artDerDatei,
	CSV_ZEILEN,
	FILE_BASE_W,
	FILE_HEAD_H,
	FILE_HINT_H,
	teileName,
	TEXT_ZEILEN,
} from './file'
import type { ShapeViewProps } from './views'

/** Vorschau: so viele Spalten der Tabelle, so lang eine Zelle (Zeilenzahlen in file.ts). */
const CSV_SPALTEN = 6
const CSV_ZELLE_ZEICHEN = 40

/** Kürzel und Art für die Karte, auch wenn die Quelle nicht gültig ist. */
function kartenText(src: string | null, name: string, bytes: number) {
	const art = artDerDatei(src, name)
	const endung = name.slice(name.lastIndexOf('.') + 1)
	const kuerzel =
		art?.kuerzel ?? (name.includes('.') ? endung.toUpperCase().slice(0, 4) : t('FILE', 'DATEI'))
	const bezeichnung = art ? t(art.bezeichnungEn, art.bezeichnung) : t('File', 'Datei')
	return {
		art,
		kuerzel,
		artZeile: bytes > 0 ? `${bezeichnung} · ${groesseText(bytes)}` : bezeichnung,
	}
}

interface KopfProps {
	src: string | null
	name: string
	bytes: number
	/** Gruppe für die Farbe des Kürzel-Felds */
	gruppe: string
	/** Link zum Herunterladen zeigen (nicht in der Druckansicht, nicht klein, nicht bei ungültiger Quelle) */
	link: boolean
	/** Zeile unter dem Namen (Art und Größe) zeigen */
	zeile?: boolean
}

/**
 * Kopf der Karte im Grundmaß: Kürzel-Feld der Art, Name einzeilig mit Auslassung in der Mitte (die Endung bleibt
 * sichtbar), darunter Art und Größe, rechts der Knopf „Herunterladen“ in der Markenfarbe. Gleiche Proportionen wie die
 * Kopiertext-Karten unter den Folien.
 */
export function DateiKopf({ src, name, bytes, gruppe, link, zeile = true }: KopfProps) {
	const { kuerzel, artZeile } = kartenText(src, name, bytes)
	const { vorn, hinten } = teileName(name)
	const href = link ? downloadUrl(src, name) : null
	return (
		<div className="board-file-head" style={{ height: FILE_HEAD_H }}>
			<span className="board-file-kuerzel" data-gruppe={gruppe} aria-hidden="true">
				{kuerzel}
			</span>
			<span className="board-file-text">
				<span className="board-file-name" title={name}>
					{vorn && <span className="board-file-name-vorn">{vorn}</span>}
					<span className="board-file-name-hinten">{hinten}</span>
				</span>
				{zeile && (
					<span className="board-file-art">
						{src ? artZeile : t('Could not load the file', 'Datei nicht ladbar')}
					</span>
				)}
			</span>
			{href && (
				<a
					className="board-file-download"
					data-testid="datei-herunterladen"
					href={href}
					download={downloadDateiname(src, name) ?? undefined}
					draggable={false}
					aria-label={t(`Download “${name}”`, `„${name}“ herunterladen`)}
				>
					<DownloadGlyph />
					<span>{t('Download', 'Herunterladen')}</span>
				</a>
			)}
		</div>
	)
}

/**
 * Datei-Karte (Text, Code, Office): weiße Karte wie die Kopiertext-Karten, im Grundmaß 960 breit und mit
 * `w / 960` skaliert. Text und Code zeigen darunter eine Vorschau der ersten Zeilen (CSV als kleine Tabelle), Office
 * einen Hinweis. Die Vorschau wird nur als Text gesetzt, nie als HTML, und erst geholt, wenn die Karte groß genug im
 * Bild steht (`small` zeigt nur Kürzel und Name, ohne Request). Ungültige Quelle: „Datei nicht ladbar“, kein Link,
 * kein Request. Druckansicht: nur der Kopf ohne Link.
 */
export const FileShape = memo(function FileShape({
	shape,
	erasing,
	small,
}: ShapeViewProps<'file'>) {
	const druck = useDruckModus()
	const { w, h, name, bytes } = shape.props
	const src = safeAssetSrc(shape.props.src, { gruppen: ['text', 'office'] })
	const { art } = kartenText(src, name, bytes)
	const gruppe = art?.gruppe ?? 'text'
	const vorschau = gruppe === 'text'
	const nurKopf = druck || !!small || !src
	// Höhe folgt der Shape (beim Einfügen nach dem Inhalt gewählt), nie niedriger als der Kopf
	const baseH = nurKopf ? FILE_HEAD_H : Math.max(FILE_HEAD_H, (h * FILE_BASE_W) / w)
	return (
		<div
			className="board-shape board-file"
			{...shapeAttrs(shape.id, false, erasing)}
			style={{ left: shape.x, top: shape.y, width: w, height: h }}
		>
			<div
				className="board-file-card"
				data-gruppe={gruppe}
				style={{
					width: FILE_BASE_W,
					height: baseH,
					transform: `scale(${w / FILE_BASE_W})`,
				}}
			>
				<DateiKopf
					src={src}
					name={name}
					bytes={bytes}
					gruppe={gruppe}
					link={!nurKopf}
					zeile={!small}
				/>
				{!nurKopf &&
					(vorschau ? (
						<DateiVorschau src={src} csv={art?.endung === 'csv'} />
					) : (
						<div className="board-file-hinweis" style={{ height: FILE_HINT_H }}>
							{t(
								'To view it on the board, add it as a PDF.',
								'Für die Ansicht auf dem Board als PDF ablegen.',
							)}
						</div>
					))}
			</div>
		</div>
	)
})

const kuerze = (text: string) =>
	[...text].length > CSV_ZELLE_ZEICHEN ? `${[...text].slice(0, CSV_ZELLE_ZEICHEN).join('')}…` : text

/** Anfang des Inhalts als Text: CSV als Tabelle, sonst die ersten Zeilen in Festbreitenschrift. */
function DateiVorschau({ src, csv }: { src: string | null; csv: boolean }) {
	const v = useTextVorschau(src, true)
	let inhalt: ReactNode
	if (v.zustand === 'laedt')
		inhalt = (
			<span className="board-file-leer">{t('Loading preview …', 'Vorschau wird geladen …')}</span>
		)
	else if (v.zustand === 'fehler' || v.text.trim() === '') {
		inhalt = <span className="board-file-leer">{t('No preview', 'Keine Vorschau')}</span>
	} else if (csv) {
		const rows = parseCsv(v.text, CSV_ZEILEN, CSV_SPALTEN, v.abgeschnitten)
		inhalt =
			rows.length === 0 ? (
				<span className="board-file-leer">{t('No preview', 'Keine Vorschau')}</span>
			) : (
				<table className="board-file-tabelle" data-testid="datei-tabelle">
					<tbody>
						{rows.map((row, i) => (
							<tr key={i} data-kopf={i === 0 ? '' : undefined}>
								{row.map((cell, j) => (
									<td key={j}>{kuerze(cell)}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			)
	} else {
		const lines = v.text.split(/\r\n|\r|\n/)
		const mehr = v.abgeschnitten || lines.length > TEXT_ZEILEN
		const text = lines.slice(0, TEXT_ZEILEN).join('\n') + (mehr ? '\n…' : '')
		inhalt = <pre className="board-file-code">{text}</pre>
	}
	return (
		<div className="board-file-vorschau" data-testid="datei-vorschau">
			{inhalt}
		</div>
	)
}
