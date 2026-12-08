import { Mark, mergeAttributes } from '@tiptap/core'

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		textColor: {
			setTextColor: (color: string) => ReturnType
			unsetTextColor: () => ReturnType
		}
	}
}

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
/** rgb()/rgba() nur mit Zahlen (Komma- oder Leerzeichen-Schreibweise, Prozent, Alpha nach `/`) */
const RGB_COLOR = /^rgba?\([\d\s.,%/]+\)$/
/** Farbnamen (red, transparent, currentcolor …): nur Buchstaben */
const NAMED_COLOR = /^[a-z]+$/i

/**
 * Farbe aus Rich-Text-Daten (fremd geschrieben) oder eingefügtem HTML: nur Hex (#rgb, #rrggbb), rgb()/rgba() mit
 * Zahlen oder Farbnamen; alles andere ergibt `null`, damit kein beliebiger CSS-Text im `style` landet.
 */
export function safeCssColor(value: unknown): string | null {
	if (typeof value !== 'string') return null
	return HEX_COLOR.test(value) || RGB_COLOR.test(value) || NAMED_COLOR.test(value) ? value : null
}

export const TextColor = Mark.create({
	name: 'textColor',

	addAttributes() {
		return {
			color: {
				default: null,
				parseHTML: (el) => safeCssColor((el as HTMLElement).style.color),
				renderHTML: (attrs) => {
					const color = safeCssColor(attrs.color)
					if (!color) return {}
					return { style: `color: ${color}` }
				},
			},
		}
	},

	parseHTML() {
		return [
			{
				tag: 'span',
				getAttrs: (el) => (safeCssColor((el as HTMLElement).style.color) ? {} : false),
			},
		]
	},

	renderHTML({ HTMLAttributes }) {
		return ['span', mergeAttributes(HTMLAttributes), 0]
	},

	addCommands() {
		return {
			setTextColor:
				(color: string) =>
				({ commands }) =>
					commands.setMark(this.name, { color }),
			unsetTextColor:
				() =>
				({ commands }) =>
					commands.unsetMark(this.name),
		}
	},
})
