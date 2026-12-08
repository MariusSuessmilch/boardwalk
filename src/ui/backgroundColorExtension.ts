import { Mark, mergeAttributes } from '@tiptap/core'
import { safeCssColor } from './textColorExtension'

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		backgroundColor: {
			setBackgroundColor: (color: string) => ReturnType
			unsetBackgroundColor: () => ReturnType
		}
	}
}

export const BackgroundColor = Mark.create({
	name: 'backgroundColor',

	addAttributes() {
		return {
			color: {
				default: null,
				parseHTML: (el) => safeCssColor((el as HTMLElement).style.backgroundColor),
				renderHTML: (attrs) => {
					const color = safeCssColor(attrs.color)
					if (!color) return {}
					return { style: `background-color: ${color}` }
				},
			},
		}
	},

	parseHTML() {
		return [
			{
				tag: 'span',
				getAttrs: (el) => ((el as HTMLElement).style.backgroundColor ? {} : false),
			},
		]
	},

	renderHTML({ HTMLAttributes }) {
		return ['span', mergeAttributes(HTMLAttributes), 0]
	},

	addCommands() {
		return {
			setBackgroundColor:
				(color: string) =>
				({ commands }) =>
					commands.setMark(this.name, { color }),
			unsetBackgroundColor:
				() =>
				({ commands }) =>
					commands.unsetMark(this.name),
		}
	},
})
