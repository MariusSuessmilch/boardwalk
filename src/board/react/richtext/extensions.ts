import type { Extensions } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { StarterKit } from '@tiptap/starter-kit'
import { BackgroundColor } from '../../../ui/backgroundColorExtension'
import { FontSize } from '../../../ui/fontSizeExtension'
import { TextColor } from '../../../ui/textColorExtension'

/**
 * Erweiterungen für Rich Text in Notes (und später Text, Formen, Pfeile). Dieselbe Liste für die statische
 * Darstellung und den Editiermodus, damit beide dasselbe Schema haben. Die drei eigenen Marks (Textfarbe,
 * Hintergrund, Schriftgröße) sind die des alten Boards.
 */
export const richTextExtensions: Extensions = [
	StarterKit.configure({
		blockquote: false,
		codeBlock: false,
		horizontalRule: false,
		link: { openOnClick: false, autolink: true },
	}),
	Highlight,
	TextColor,
	BackgroundColor,
	FontSize,
]
