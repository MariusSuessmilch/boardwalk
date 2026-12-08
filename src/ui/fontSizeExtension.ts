import { Mark, mergeAttributes } from '@tiptap/core'

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		fontSize: {
			setFontSize: (size: string) => ReturnType
			unsetFontSize: () => ReturnType
		}
	}
}

// Schriftgröße je Textbereich. Gespeichert als CSS-Länge (z. B. "24px"), damit die Mark im Editiermodus
// (contenteditable) und in der statischen Darstellung gleich aussieht: `richTextToHtml` serialisiert mit demselben
// Schema (src/board/react/richtext/), auch in der Druckansicht; beide geben den Inline-Style aus.
const PX_SIZE = /^\d+(\.\d+)?px$/

/** Schriftgröße aus Rich-Text-Daten oder eingefügtem HTML: nur px-Werte, sonst `null` (kein beliebiger CSS-Text). */
export function safeFontSize(value: unknown): string | null {
	return typeof value === 'string' && PX_SIZE.test(value) ? value : null
}

export const FontSize = Mark.create({
	name: 'fontSize',

	addAttributes() {
		return {
			size: {
				default: null,
				parseHTML: (el) => safeFontSize((el as HTMLElement).style.fontSize),
				renderHTML: (attrs) => {
					const size = safeFontSize(attrs.size)
					if (!size) return {}
					return { style: `font-size: ${size}` }
				},
			},
		}
	},

	parseHTML() {
		return [
			{
				tag: 'span',
				getAttrs: (el) => (safeFontSize((el as HTMLElement).style.fontSize) ? {} : false),
			},
		]
	},

	renderHTML({ HTMLAttributes }) {
		return ['span', mergeAttributes(HTMLAttributes), 0]
	},

	addCommands() {
		return {
			setFontSize:
				(size: string) =>
				({ commands }) =>
					commands.setMark(this.name, { size }),
			unsetFontSize:
				() =>
				({ commands }) =>
					commands.unsetMark(this.name),
		}
	},
})
