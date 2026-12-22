import { t } from '../../i18n'
import {
	Fragment,
	Suspense,
	lazy,
	memo,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type ReactNode,
} from 'react'
import type { ContentDoc, ContentLink } from '../content/types'
import './content.css'
import { DOC_HEIGHT, DOC_WIDTH } from './constants'
import { installCopyButtons, type ZoomSource } from './copy-buttons'
import { copyDoc, prefetchDocText, useCopyNotice } from './doc-copy'
import { installInteraktiv } from './interaktiv'
import {
	dateiName,
	dateiUnterzeile,
	type FrameLayout,
	type PillGroup,
	type PlacedConnector,
	type PlacedElement,
} from './layout'
import { SlideHtml } from './SlideHtml'
import { useTextEdit } from './text-edit/context'
import { SlideVideo } from './SlideVideo'
import { VideoCard } from './VideoCard'
import type { Lod } from './view'

/** Quiz-Karte als eigener Chunk: geladen erst für Frames mit `quiz` (Bundle-Budget des Startpfads). */
const QuizKarte = lazy(() => import('./quiz/QuizKarte'))

interface Props {
	layout: FrameLayout
	lod: Lod
	/** Außerhalb des Culling-Bereichs, aber eingehängt gehalten (Keep-alive): unsichtbar, ohne Layout und Malen */
	hidden?: boolean
	/** Folien-HTML auch als Vorschaubild geladen halten (Keep-alive), damit es beim Wiederkehren sofort da ist */
	keepHtml?: boolean
	onOpenDoc: (doc: ContentDoc) => void
	/**
	 * Kopier-Symbole an den Kopiertexten der Folie (`ContentDoc.anker`), in Bildschirmgröße nach dem Zoom dieser
	 * Kamera. Ohne (Druckansicht) gibt es keine Symbole.
	 */
	copyZoom?: ZoomSource
	/**
	 * Board zum Bedienen (nicht die Druckansicht): interaktive Bereiche der Folie startbar, Video-Karten über dem Frame.
	 * Ohne bleibt die Folie ein Standbild und die Videos fehlen.
	 */
	interaktiv?: boolean
}

/**
 * Ein Content-Frame in Seitenkoordinaten: Vorschaubild (klein bzw. groß), darüber in der Nahansicht das HTML, dazu
 * native Elemente, Link-Pillen, Kopiertext- und Datei-Karten, Video-Karten und die Verbinder, die von ihm ausgehen. Ändert sich
 * nur bei LOD-Wechsel, nie pro Kamerabild. Aus dem Bild gecullt bleibt er eingehängt, aber versteckt (`hidden`):
 * Elemente, Shadow Root und Bilder werden beim Wiederkehren nicht neu aufgebaut.
 */
export const FrameView = memo(function FrameView({
	layout,
	lod,
	hidden = false,
	keepHtml = false,
	onOpenDoc,
	copyZoom,
	interaktiv = false,
}: Props) {
	const { frame, scale } = layout
	const texts = useTextEdit()
	const html = lod === 'html' && !hidden
	const [ready, setReady] = useState(false)
	if (!html && ready) setReady(false)
	const markReady = useCallback(() => setReady(true), [])
	const decorate = useMemo(
		() =>
			copyZoom && frame.kopiertexte.some((d) => d.anker !== undefined)
				? (root: ShadowRoot) => installCopyButtons(root, { frame, scale, zoom: copyZoom })
				: undefined,
		[copyZoom, frame, scale],
	)
	const decorateShown = useMemo(
		() =>
			interaktiv && frame.interaktiv?.length
				? (root: ShadowRoot) => installInteraktiv(root, { frame })
				: undefined,
		[interaktiv, frame],
	)
	const videoActive = !hidden && lod !== 'thumb-s'
	const sharp = html && ready
	// Kleines Vorschaubild in der Übersicht; das große wird erst geladen, wenn der Frame größer wird, und bleibt dann.
	const smallThumb = frame.slide.thumbSmall
	const wantLarge = !smallThumb || (lod !== 'thumb-s' && !hidden)
	const [large, setLarge] = useState(wantLarge)
	if (wantLarge && !large) setLarge(true)
	const [largeLoaded, setLargeLoaded] = useState(false)
	const thumbStyle = (shown: boolean) =>
		!shown ? { display: 'none' } : sharp ? { visibility: 'hidden' as const } : undefined

	return (
		<div
			className="board-frame"
			data-frame-id={frame.id}
			data-lod={lod}
			data-ready={sharp ? '1' : undefined}
			style={{
				left: frame.x,
				top: frame.y,
				width: frame.w,
				height: frame.h,
				display: hidden ? 'none' : undefined,
			}}
		>
			{smallThumb && (
				<img
					className="board-thumb board-thumb-s"
					src={smallThumb}
					alt=""
					decoding="async"
					loading="lazy"
					draggable={false}
					style={thumbStyle(!wantLarge || !largeLoaded)}
				/>
			)}
			{large && (
				<img
					className="board-thumb"
					src={frame.slide.thumb}
					alt=""
					decoding="async"
					loading="lazy"
					draggable={false}
					onLoad={() => setLargeLoaded(true)}
					style={thumbStyle(wantLarge)}
				/>
			)}
			{(html || keepHtml) && (
				<SlideHtml
					url={frame.slide.html}
					width={frame.slide.width}
					height={frame.slide.height}
					scale={scale}
					visible={html}
					onReady={markReady}
					decorate={decorate}
					decorateShown={decorateShown}
					frameId={frame.id}
					texts={texts}
					zoom={copyZoom}
				/>
			)}
			{interaktiv &&
				videoActive &&
				frame.quiz?.map((quiz) => (
					<Suspense key={quiz.nr} fallback={null}>
						<QuizKarte frame={frame} quiz={quiz} zoom={copyZoom} />
					</Suspense>
				))}
			{interaktiv &&
				frame.slideVideos?.map((video) => (
					<SlideVideo key={video.nr} video={video} active={videoActive} zoom={copyZoom} />
				))}
			{interaktiv &&
				layout.videos.map((card) => (
					<VideoCard key={card.video.baustein} card={card} active={videoActive} />
				))}
			{layout.elements.map((placed, i) => (
				<Element key={i} placed={placed} />
			))}
			{layout.connectors.map((connector) => (
				<Connector key={connector.key} connector={connector} />
			))}
			{layout.pills.map((group) => (
				<Pills key={group.key} group={group} />
			))}
			{layout.docs.map(({ doc, box }) =>
				doc.art === 'datei' ? (
					<DateiCardView key={doc.url} doc={doc} box={box} zoom={copyZoom} />
				) : (
					<DocCardView
						key={doc.url}
						doc={doc}
						box={box}
						prefetch={!hidden && lod === 'html'}
						onOpen={onOpenDoc}
					/>
				),
			)}
		</div>
	)
})

/**
 * Kopiertext-Karte: zwei gleichrangige Knöpfe nebeneinander, kein verschachtelter Button. Links Symbol und Titel
 * (öffnet das Panel zum Lesen), rechts „Kopieren“ (legt den Text sofort in die Zwischenablage).
 */
/** Karte im Grundmaß, auf die Größe ihrer Box gebracht (`docCards` in layout.ts). */
const cardStyle = (box: { x: number; y: number; w: number; h: number }) => ({
	left: box.x,
	top: box.y,
	width: DOC_WIDTH,
	height: DOC_HEIGHT,
	transform: `scale(${box.w / DOC_WIDTH})`,
	transformOrigin: '0 0',
})

function DocCardView({
	doc,
	box,
	prefetch,
	onOpen,
}: {
	doc: ContentDoc
	box: { x: number; y: number; w: number; h: number }
	prefetch: boolean
	onOpen: (doc: ContentDoc) => void
}) {
	const notice = useCopyNotice()
	const done = notice?.url === doc.url ? notice.status : null
	useEffect(() => {
		if (prefetch) prefetchDocText(doc)
	}, [prefetch, doc])
	const warm = () => prefetchDocText(doc)
	return (
		<div className="board-doc" style={cardStyle(box)} data-copied={done ?? undefined}>
			<button type="button" className="board-doc-open" onClick={() => onOpen(doc)}>
				<span className="board-doc-icon" aria-hidden="true">
					<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
						<path
							d="M5 2.5 H11.5 L15.5 6.5 V17.5 H5 Z M11.5 2.5 V6.5 H15.5 M7.8 10 H12.7 M7.8 12.6 H12.7 M7.8 15.2 H10.8"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</span>
				<span className="board-doc-text">
					<span className="board-doc-title">{doc.titel}</span>
					<span className="board-doc-kind">{t('Text to copy', 'Kopiertext')}</span>
				</span>
			</button>
			<button
				type="button"
				className="board-doc-copy"
				onClick={() => void copyDoc(doc)}
				onPointerEnter={warm}
				onPointerDown={warm}
				onFocus={warm}
				aria-label={t(`Copy ${doc.titel}`, `${doc.titel} kopieren`)}
			>
				<CopyGlyph done={done === 'ok'} />
				<span>
					{done === 'ok'
						? t('Copied', 'Kopiert')
						: done === 'fehler'
							? t('Not copied', 'Nicht kopiert')
							: t('Copy', 'Kopieren')}
				</span>
			</button>
		</div>
	)
}

/**
 * Karte einer Datei zum Herunterladen (`art: 'datei'`): gleiche Karte wie beim Kopiertext, aber die ganze Karte ist ein
 * Link mit `download` (gleiche Herkunft, der Browser speichert unter `dateiname`), rechts der Knopf „Herunterladen“.
 * Kein Panel, nichts wird vorab geladen, nichts im Y.Doc. Das Board lässt Klicks auf Links in Ruhe (`ownsPointer` in
 * BoardCanvas): keine Auswahl, kein Verschieben. Auf Touch hält `--inv-z` (1 / Zoom, nur bei Zoomänderung gesetzt) die
 * Trefferfläche mindestens 44 × 44 Bildschirm-px groß (board.css).
 */
function DateiCardView({
	doc,
	box,
	zoom,
}: {
	doc: ContentDoc
	box: { x: number; y: number; w: number; h: number }
	zoom?: ZoomSource
}) {
	const ref = useRef<HTMLAnchorElement>(null)
	useEffect(() => {
		const el = ref.current
		if (!el || !zoom) return
		let lastZ = NaN
		const apply = (z: number) => {
			if (z === lastZ || !(z > 0)) return
			lastZ = z
			el.style.setProperty('--inv-z', String(1 / z))
		}
		apply(zoom.camera.z)
		return zoom.subscribe((camera) => apply(camera.z))
	}, [zoom])
	const name = dateiName(doc)
	const zeile = dateiUnterzeile(doc)
	return (
		<a
			ref={ref}
			className="board-doc board-doc-datei"
			href={doc.url}
			download={name}
			draggable={false}
			style={cardStyle(box)}
			title={name}
			aria-label={t(`Download ${doc.titel} (${zeile})`, `${doc.titel} herunterladen (${zeile})`)}
		>
			<span className="board-doc-open">
				<span className="board-doc-icon" aria-hidden="true">
					<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
						<path
							d="M5 2.5 H11.5 L15.5 6.5 V17.5 H5 Z M11.5 2.5 V6.5 H15.5 M10.25 9 V14.6 M7.9 12.4 L10.25 14.7 L12.6 12.4"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</span>
				<span className="board-doc-text">
					<span className="board-doc-title">{doc.titel}</span>
					<span className="board-doc-kind">{zeile}</span>
				</span>
			</span>
			<span className="board-doc-copy board-doc-download" aria-hidden="true">
				<DownloadGlyph />
				<span>{t('Download', 'Herunterladen')}</span>
			</span>
		</a>
	)
}

/** Pfeil nach unten auf eine Ablage. */
function DownloadGlyph() {
	return (
		<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
			<path
				d="M10 3.5 V12.5 M6 8.8 L10 12.8 L14 8.8 M4 16.2 H16"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	)
}

/** Kopier-Symbol, bei Erfolg ein Haken. */
export function CopyGlyph({ done }: { done: boolean }) {
	return (
		<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
			{done ? (
				<path d="M4 10.5 L8.2 14.7 L16 5.8" strokeLinecap="round" strokeLinejoin="round" />
			) : (
				<path d="M7 7 H15 V16 H7 Z M5 13 V4 H12.5" strokeLinecap="round" strokeLinejoin="round" />
			)}
		</svg>
	)
}

function Element({ placed: { element, style, textStyle } }: { placed: PlacedElement }) {
	return (
		<div className={`board-element board-element-${element.art}`} style={style}>
			{element.art === 'bild' ? (
				<img src={element.src} alt="" decoding="async" loading="lazy" draggable={false} />
			) : (
				element.text && <span style={textStyle}>{element.text}</span>
			)}
		</div>
	)
}

/** Pfeil zwischen zwei Frames: SVG in Frame-Koordinaten (über die Box gelegt), Beschriftung mittig. */
function Connector({ connector }: { connector: PlacedConnector }) {
	const { box, points, head, color, width, label } = connector
	return (
		<>
			<svg
				className="board-connector"
				style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
				viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
				aria-hidden="true"
			>
				<polyline
					points={points.map((p) => `${p.x},${p.y}`).join(' ')}
					fill="none"
					stroke={color}
					strokeWidth={width}
					strokeLinejoin="round"
				/>
				<polygon points={head.map((p) => `${p.x},${p.y}`).join(' ')} fill={color} />
			</svg>
			{label && (
				<span
					className="board-connector-label"
					style={{ left: label.at.x, top: label.at.y, fontSize: label.fontSize, color }}
				>
					{label.text}
				</span>
			)}
		</>
	)
}

function PillAnchor({
	link,
	className,
	children,
}: {
	link: ContentLink
	className: string
	children: ReactNode
}) {
	return (
		<a
			className={className}
			href={link.url}
			target="_blank"
			rel="noopener noreferrer"
			title={link.url}
			draggable={false}
		>
			{children}
		</a>
	)
}

const PILL_ICON = (
	<span className="board-pill-icon" aria-hidden="true">
		↗
	</span>
)

/** Ein Feld: ein Link als Pille, mehrere Links (gleiches Miro-Textfeld) in einer Pille, getrennt durch „·“. */
function Field({ links }: { links: ContentLink[] }) {
	if (links.length === 1) {
		return (
			<PillAnchor link={links[0]} className="board-pill">
				{PILL_ICON}
				<span className="board-pill-label">{links[0].label}</span>
			</PillAnchor>
		)
	}
	return (
		<span className="board-pill board-pill-feld">
			{PILL_ICON}
			<span className="board-pill-label">
				{links.map((link, i) => (
					<Fragment key={i}>
						{i > 0 && (
							<span className="board-pill-sep" aria-hidden="true">
								·
							</span>
						)}
						<PillAnchor link={link} className="board-pill-link">
							{link.label}
						</PillAnchor>
					</Fragment>
				))}
			</span>
		</span>
	)
}

function Pills({ group }: { group: PillGroup }) {
	const { box } = group
	return (
		<div
			className={`board-pills board-pills-${group.kind}`}
			style={
				{
					left: box.x,
					top: box.y,
					width: box.w,
					height: box.h,
					fontSize: group.fontSize,
					'--lines': group.lines,
				} as CSSProperties
			}
			data-lines={group.lines > 1 ? group.lines : undefined}
		>
			{group.felder.map((links, i) => (
				<Field key={i} links={links} />
			))}
		</div>
	)
}

/**
 * Titel über dem Frame, in Bildschirmgröße (Ebene setzt --z und --inv-z). `room`: freier Platz darüber in
 * Board-Einheiten (`roomAbove`), reicht er nicht für die Zeile, bleibt der Titel weg. `stage`: Der Frame füllt das
 * Bild (aktuelle Folie); sein Titel steht dann schon in der Folien-Navigation und bleibt weg.
 */
export const FrameLabel = memo(function FrameLabel({
	layout,
	room,
	stage,
}: {
	layout: FrameLayout
	room: number
	stage: boolean
}) {
	const { frame } = layout
	return (
		<div
			className="board-label-anchor"
			data-label-for={frame.id}
			data-stage={stage ? '' : undefined}
			style={
				{
					left: frame.x,
					top: frame.y,
					'--fw': frame.w,
					'--room': Math.min(room, 1e6),
				} as CSSProperties
			}
		>
			<div className="board-label">{frame.titel}</div>
		</div>
	)
})
