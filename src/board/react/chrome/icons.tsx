import type { ReactNode } from 'react'

/** Ein Icon-Maß für die ganze Oberfläche (Werkzeugleiste, Panels): 20-px-Box, Strich 1,6 px. */
export const ICON_SIZE = 20
const ICON_STROKE_PX = 1.6

/**
 * Schlichte eigene Icons (keine Fremd-Grafiken), gezeichnet im 20er-Raster. Kleinere Icons (Pfeil zum Aufklappen,
 * Schließen) behalten dieselbe Strichstärke in Bildschirm-px, damit nebeneinander alles gleich schwer wirkt.
 */
export const icon = (children: ReactNode, size = ICON_SIZE) => (
	<svg
		width={size}
		height={size}
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		strokeWidth={Math.round(((ICON_STROKE_PX * 20) / size) * 100) / 100}
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		{children}
	</svg>
)

export const MenuIcon = () => icon(<path d="M3.5 5.5 H16.5 M3.5 10 H16.5 M3.5 14.5 H16.5" />)

/** Präsentieren: Play im Rahmen */
export const PresentIcon = () =>
	icon(
		<>
			<rect x="2.5" y="4" width="15" height="11" rx="1.6" />
			<path d="M8.4 7.2 L12.4 9.5 L8.4 11.8 Z" fill="currentColor" />
			<path d="M7 17.5 H13" />
		</>,
	)

/** Leitfaden (nur Staff): aufgeschlagenes Buch */
export const LeitfadenIcon = () =>
	icon(
		<>
			<path d="M10 5.5 C8.4 4.3 6.2 3.8 3.5 4 V15 C6.2 14.8 8.4 15.3 10 16.5 C11.6 15.3 13.8 14.8 16.5 15 V4 C13.8 3.8 11.6 4.3 10 5.5 Z" />
			<path d="M10 5.5 V16.5" />
		</>,
	)

/** Leitfaden im eigenen Fenster (Bühnenleiste): Buch mit Pfeil nach außen */
export const LeitfadenFensterIcon = () =>
	icon(
		<>
			<path d="M8.5 7.6 C7.2 6.7 5.4 6.3 3 6.4 V15.4 C5.4 15.3 7.2 15.7 8.5 16.6 C9.8 15.7 11.6 15.3 14 15.4 V6.4 C11.6 6.3 9.8 6.7 8.5 7.6 Z" />
			<path d="M8.5 7.6 V16.6" />
			<path d="M13.5 2.5 H17.5 V6.5 M17.5 2.5 L13.6 6.4" />
		</>,
	)

/** Werkzeugleiste einblenden (Bühnenleiste): Fenster mit Leiste links; ein Stift sähe neben dem Laser gleich aus */
export const WerkzeugleisteIcon = () =>
	icon(
		<>
			<rect x="3" y="3.5" width="14" height="13" rx="2" />
			<path d="M7.5 3.5 V16.5" />
			<path d="M5.2 7 H5.3 M5.2 10 H5.3 M5.2 13 H5.3" />
		</>,
	)

export const FitIcon = () =>
	icon(
		<>
			<path d="M3.5 7.5 V4.5 A1 1 0 0 1 4.5 3.5 H7.5 M12.5 3.5 H15.5 A1 1 0 0 1 16.5 4.5 V7.5 M16.5 12.5 V15.5 A1 1 0 0 1 15.5 16.5 H12.5 M7.5 16.5 H4.5 A1 1 0 0 1 3.5 15.5 V12.5" />
			<rect x="7" y="7" width="6" height="6" rx="0.8" />
		</>,
	)

export const PlusIcon = () => icon(<path d="M10 4.5 V15.5 M4.5 10 H15.5" />)

export const MinusIcon = () => icon(<path d="M4.5 10 H15.5" />)

export const HelpIcon = () =>
	icon(
		<>
			<circle cx="10" cy="10" r="7" />
			<path d="M7.8 8 A2.2 2.2 0 1 1 10.8 10.1 C10.1 10.5 10 11 10 11.8" />
			<circle cx="10" cy="14.3" r="0.6" fill="currentColor" stroke="none" />
		</>,
	)

export const UndoIcon = () =>
	icon(
		<>
			<path d="M7 5.5 L3.5 9 L7 12.5" />
			<path d="M3.5 9 H12 A4 4 0 0 1 12 17 H9" />
		</>,
	)

export const RedoIcon = () =>
	icon(
		<>
			<path d="M13 5.5 L16.5 9 L13 12.5" />
			<path d="M16.5 9 H8 A4 4 0 0 0 8 17 H11" />
		</>,
	)

export const ChevronLeftIcon = () => icon(<path d="M12 4.5 L6.5 10 L12 15.5" />)

export const ChevronRightIcon = () => icon(<path d="M8 4.5 L13.5 10 L8 15.5" />)

export const ChevronDownIcon = ({ size = 14 }: { size?: number }) =>
	icon(<path d="M5.5 8 L10 12.5 L14.5 8" />, size)

export const SmileIcon = () =>
	icon(
		<>
			<circle cx="10" cy="10" r="7" />
			<path d="M6.8 11.6 C7.6 13 8.7 13.6 10 13.6 C11.3 13.6 12.4 13 13.2 11.6" />
			<circle cx="7.6" cy="8.2" r="0.7" fill="currentColor" stroke="none" />
			<circle cx="12.4" cy="8.2" r="0.7" fill="currentColor" stroke="none" />
		</>,
	)

export const ShapesIcon = () =>
	icon(
		<>
			<rect x="3" y="9.5" width="7.5" height="7.5" rx="1" />
			<circle cx="13.2" cy="6.8" r="3.8" />
		</>,
	)

export const CloseIcon = () => icon(<path d="M5 5 L15 15 M15 5 L5 15" />, 16)

export const DuplicateIcon = () =>
	icon(
		<>
			<rect x="7" y="7" width="9.5" height="9.5" rx="1.5" />
			<path d="M13 5 V4.5 A1.5 1.5 0 0 0 11.5 3 H5 A1.5 1.5 0 0 0 3.5 4.5 V11 A1.5 1.5 0 0 0 5 12.5 H5.5" />
		</>,
	)

export const TrashIcon = () =>
	icon(
		<>
			<path d="M4 5.5 H16 M7.5 5.5 V4 A1 1 0 0 1 8.5 3 H11.5 A1 1 0 0 1 12.5 4 V5.5" />
			<path d="M5.5 5.5 L6.3 16 A1 1 0 0 0 7.3 17 H12.7 A1 1 0 0 0 13.7 16 L14.5 5.5" />
			<path d="M8.5 8.5 V14 M11.5 8.5 V14" />
		</>,
	)

export const CheckIcon = () => icon(<path d="M4.5 10.5 L8.3 14 L15.5 6.5" />, 16)

/** Logo-Marke: kleiner Workflow (Trigger verzweigt auf zwei Aktionen) in CI-Farben, keine Fremdmarke */
export const BrandMark = () => (
	<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
		<rect x="1" y="1" width="20" height="20" rx="6" fill="#212121" />
		<path
			d="M9 11 C11 11 11 6.25 13 6.25 M9 11 C11 11 11 15.75 13 15.75"
			fill="none"
			stroke="#fafafa"
			strokeWidth="1.3"
			strokeLinecap="round"
		/>
		<rect x="4" y="8.5" width="5" height="5" rx="1.5" fill="#87cdcb" />
		<rect x="13" y="4" width="4.5" height="4.5" rx="1.3" fill="#fafafa" />
		<rect x="13" y="13.5" width="4.5" height="4.5" rx="1.3" fill="#db73a6" />
	</svg>
)
