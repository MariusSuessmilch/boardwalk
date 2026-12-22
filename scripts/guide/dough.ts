/**
 * The shape of a piece of dough that is folded over from one side, seen from above. The recipe slide of the example
 * course (docs/guide/example/) and its film both draw it: `npm run guide:folding`.
 */
export type Vec = readonly [number, number]
/** One layer of dough: its outline, and whether its underside faces up. */
export interface Layer {
	outline: Vec[]
	flipped: boolean
}

export const RADIUS = 70
/** Distance of the fold from the middle. */
export const FOLD = 36

export const round = (): Layer[] => [
	{
		flipped: false,
		outline: Array.from({ length: 180 }, (_, i) => {
			const a = (i / 180) * 2 * Math.PI
			return [RADIUS * Math.cos(a), RADIUS * Math.sin(a)] as const
		}),
	},
]

/** The part of an outline above (`above`) or below the line y = `line`. */
function cut(outline: Vec[], line: number, above: boolean): Vec[] {
	const inside = ([, y]: Vec) => (above ? y <= line : y >= line)
	return outline.flatMap((p, i) => {
		const q = outline[(i + 1) % outline.length]
		const part: Vec[] = inside(p) ? [p] : []
		if (inside(p) !== inside(q)) {
			const t = (line - p[1]) / (q[1] - p[1])
			part.push([p[0] + t * (q[0] - p[0]), line])
		}
		return part
	})
}

/**
 * Folds the top side over. `turn`: 1 = still flat, 0 = standing up, -1 = lying on the dough. `stretch`: how much longer
 * the side has been pulled. The folded layers come last, they lie on top.
 */
export function fold(layers: Layer[], turn: number, stretch = 1): { rest: Layer[]; flap: Layer[] } {
	const parts = (above: boolean) =>
		layers
			.map((layer) => ({ ...layer, outline: cut(layer.outline, -FOLD, above) }))
			.filter((layer) => layer.outline.length > 2)
	const flap = parts(true).map(({ outline, flipped }) => ({
		flipped: turn < 0 ? !flipped : flipped,
		outline: outline.map(([x, y]) => [x, -FOLD + (y + FOLD) * turn * stretch] as const),
	}))
	return { rest: parts(false), flap: turn < 0 ? flap.reverse() : flap }
}

/** Turns the dough by an angle (degrees, clockwise). */
export const rotate = (layers: Layer[], degrees: number): Layer[] => {
	const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
	return layers.map((layer) => ({
		...layer,
		outline: layer.outline.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos] as const),
	}))
}

/** The dough after this many folds, turned by a quarter after each one. */
export function afterFolds(count: number): Layer[] {
	let layers = round()
	for (let i = 0; i < count; i++) {
		const { rest, flap } = fold(layers, -1)
		layers = rotate([...rest, ...flap], 90)
	}
	return layers
}

const DOUGH = '#ead9bd'
const UNDERSIDE = '#d9c19a'
export const INK = '#1d1c1a'
export const ACCENT = '#b23a0e'

const CRUST = '#8f7044'

/** `look`: further attributes for the layers that were folded over. */
export const path = (layers: Layer[], line = 2, look = '') =>
	layers
		.map(({ outline, flipped }) => {
			const d = outline.map(([x, y]) => `${+x.toFixed(1)} ${+y.toFixed(1)}`).join('L')
			return `<path d="M${d}Z" fill="${flipped ? UNDERSIDE : DOUGH}" stroke="${CRUST}" stroke-width="${line}" stroke-linejoin="round"${flipped ? look : ''}/>`
		})
		.join('')
