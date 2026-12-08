import { EMPTY_TEXT_WIDTH_EM, FONT_SIZES, LINE_HEIGHT, TEXT_MIN_WIDTH_EM } from '../../core'
import type { ColorName, SizeName, TextProps, Vec } from '../../core'
import { emptyDoc, textDoc } from '../richtext/doc'
import type { ShapeDef } from './defs'

/** Schmalste Breite eines Textes, auch leer noch anklickbar. */
export function textMinWidth(size: SizeName): number {
	return FONT_SIZES[size] * TEXT_MIN_WIDTH_EM
}

/** Breite eines leeren Textes (Platzhalter „Text“), wie in der Geometrie. */
export function emptyTextWidth(size: SizeName): number {
	return FONT_SIZES[size] * EMPTY_TEXT_WIDTH_EM
}

/** Neuer, leerer Text mit automatischer Breite. */
export function newTextProps(color: ColorName, size: SizeName): TextProps {
	return { w: textMinWidth(size), color, size, richText: emptyDoc(), autoSize: true }
}

/** Linke obere Ecke eines neuen Textes, damit die erste Zeile mittig auf dem Klickpunkt liegt. */
export function textOrigin(point: Vec, size: SizeName): Vec {
	return { x: point.x, y: point.y - (FONT_SIZES[size] * LINE_HEIGHT) / 2 }
}

/** Schriftgröße gesetzter Emojis. */
export const EMOJI_SIZE: SizeName = 'xl'

/**
 * Emoji als eigener Text mit der Mitte auf `center`: eine Zeile hoch und eine Schriftgröße breit (so breit ist ein
 * Emoji, und so breit ist ein Text mindestens), damit Rahmen und Zeichen übereinanderliegen.
 */
export function emojiText(
	emoji: string,
	center: Vec,
	color: ColorName,
): { x: number; y: number; props: TextProps } {
	const w = textMinWidth(EMOJI_SIZE)
	const h = FONT_SIZES[EMOJI_SIZE] * LINE_HEIGHT
	return {
		x: center.x - w / 2,
		y: center.y - h / 2,
		props: { w, color, size: EMOJI_SIZE, richText: textDoc(emoji), autoSize: true },
	}
}

/**
 * Text: Höhe aus dem Inhalt (gemessen), Breite automatisch bis zur ersten Größenänderung über die Griffe, danach
 * fest mit Umbruch. Leere Texte bleiben stehen: Sie zeigen einen grauen Platzhalter und behalten eine Mindestgröße
 * (Geometrie), damit man sie wiederfindet, auswählt und weiter bearbeitet.
 */
export const textDef: ShapeDef<'text'> = {
	type: 'text',
	aspectLocked: false,
	editable: true,
	styles: ['color', 'size'],
	resize: (shape, sx) => ({
		props: { w: Math.max(textMinWidth(shape.props.size), shape.props.w * sx), autoSize: false },
	}),
}
