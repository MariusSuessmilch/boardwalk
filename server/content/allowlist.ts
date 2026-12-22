/* eslint-disable no-control-regex -- control characters are exactly what these rules look for */
/**
 * The allowlist for slide content, as data (design section C.5). One source of truth: the checks read it, and
 * documentation can be generated from it later. Everything that is not listed here is rejected, nothing is repaired.
 *
 * Derived from the 393 slide fragments of the five courses in `public/board-content/` (tag and attribute census of
 * 2026-11-22). Extensions beyond the design draft are marked "census" or "extension" with the reason.
 */

/** Version of this list; bump when a rule changes so that stored results can be told apart. */
export const ALLOWLIST_VERSION = 2

export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
export const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink'
export const MATHML_NAMESPACE = 'http://www.w3.org/1998/Math/MathML'

/**
 * HTML elements. `thead tbody` are in the design; `table tr th td` are the table parts that the real content uses.
 * `a` and `button` carry extra rules (below). Nothing that loads, embeds, submits or changes the document.
 */
export const HTML_ELEMENTS: readonly string[] = [
	'div',
	'span',
	'p',
	'b',
	'i',
	'em',
	'strong',
	's',
	'q',
	'mark',
	'code',
	'pre',
	'kbd',
	'br',
	'wbr',
	'small',
	'sub',
	'sup',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'ul',
	'ol',
	'li',
	'dl',
	'dt',
	'dd',
	'table',
	'thead',
	'tbody',
	'tr',
	'th',
	'td',
	'section',
	'header',
	'footer',
	'main',
	'aside',
	'article',
	'blockquote',
	'figure',
	'figcaption',
	'img',
	'a',
	'button',
	'style',
]

/**
 * SVG elements (design list). Not allowed: `a` (its `xlink:href` is a navigation vector), `script`, `animate`, `set`,
 * `animateMotion`, `animateTransform` (they can rewrite `href`), `filter` and `pattern` (can pull in other documents),
 * `switch`, `view`, `cursor`, `handler`, `listener`.
 */
export const SVG_ELEMENTS: readonly string[] = [
	'svg',
	'g',
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polyline',
	'polygon',
	'text',
	'tspan',
	'defs',
	'use',
	'symbol',
	'marker',
	'linearGradient',
	'radialGradient',
	'stop',
	'clipPath',
	'mask',
	'image',
	'foreignObject',
	'title',
	'desc',
	'style',
]

/** SVG elements whose content must be text only: their children are parsed as HTML or as raw text, a mutation vector. */
export const SVG_TEXT_ONLY_ELEMENTS: readonly string[] = ['style', 'title', 'desc']

/**
 * Elements that are rejected with a specific rule, so that the report says what is wrong. Everything else that is not
 * allowed is reported as `element-not-allowed`.
 */
export const FORBIDDEN_ELEMENTS: Readonly<Record<string, string>> = {
	script: 'element-script',
	iframe: 'element-embed',
	frame: 'element-embed',
	frameset: 'element-embed',
	object: 'element-embed',
	embed: 'element-embed',
	applet: 'element-embed',
	form: 'element-form',
	input: 'element-form',
	textarea: 'element-form',
	select: 'element-form',
	option: 'element-form',
	optgroup: 'element-form',
	datalist: 'element-form',
	fieldset: 'element-form',
	output: 'element-form',
	html: 'element-document',
	head: 'element-document',
	body: 'element-document',
	title: 'element-document',
	base: 'element-document',
	link: 'element-document',
	meta: 'element-document',
	xmp: 'element-raw-text',
	plaintext: 'element-raw-text',
	noembed: 'element-raw-text',
	noframes: 'element-raw-text',
	noscript: 'element-raw-text',
	template: 'element-template',
	animate: 'element-svg-animation',
	set: 'element-svg-animation',
	animateMotion: 'element-svg-animation',
	animateTransform: 'element-svg-animation',
	discard: 'element-svg-animation',
}

/** Attributes allowed on every element (both namespaces). `aria-*` and `data-*` are allowed by prefix. */
export const GLOBAL_ATTRIBUTES: readonly string[] = [
	'class',
	'id',
	'lang',
	'dir',
	'title',
	'role',
	'hidden',
	'style',
]
export const GLOBAL_ATTRIBUTE_PREFIXES: readonly string[] = ['aria-', 'data-']

/** Extra attributes of HTML elements. */
export const HTML_ELEMENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
	// `download` (extension): a link to a document of the pack, saved under a name.
	a: ['href', 'target', 'rel', 'download'],
	img: ['src', 'alt', 'width', 'height', 'loading', 'decoding'],
	button: ['type'],
	ol: ['start'],
	// extension: column and row spans, the only table attributes a layout needs.
	th: ['colspan', 'rowspan'],
	td: ['colspan', 'rowspan'],
}

/** SVG geometry and presentation attributes, allowed on every allowed SVG element (census plus common companions). */
export const SVG_ATTRIBUTES: readonly string[] = [
	'viewBox',
	'preserveAspectRatio',
	'width',
	'height',
	'x',
	'y',
	'x1',
	'y1',
	'x2',
	'y2',
	'cx',
	'cy',
	'r',
	'rx',
	'ry',
	'fx',
	'fy',
	'd',
	'points',
	'transform',
	'dx',
	'dy',
	'rotate',
	'textLength',
	'lengthAdjust',
	'offset',
	'pathLength',
	'fill',
	'fill-opacity',
	'fill-rule',
	'stroke',
	'stroke-width',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-dasharray',
	'stroke-dashoffset',
	'stroke-opacity',
	'stroke-miterlimit',
	'opacity',
	'color',
	'display',
	'visibility',
	'overflow',
	'clip-path',
	'clip-rule',
	'mask',
	'marker-start',
	'marker-mid',
	'marker-end',
	'stop-color',
	'stop-opacity',
	'gradientUnits',
	'gradientTransform',
	'spreadMethod',
	'maskUnits',
	'maskContentUnits',
	'clipPathUnits',
	'markerUnits',
	'markerWidth',
	'markerHeight',
	'refX',
	'refY',
	'orient',
	'font-family',
	'font-size',
	'font-weight',
	'font-style',
	'letter-spacing',
	'word-spacing',
	'text-anchor',
	'text-decoration',
	'dominant-baseline',
	'alignment-baseline',
	'baseline-shift',
	'vector-effect',
	'paint-order',
	'shape-rendering',
	'text-rendering',
	'xml:space',
	'version',
	'pointer-events',
]

/** Presentation attributes whose value may contain `url(…)`: their value goes through the CSS check. */
export const SVG_PAINT_ATTRIBUTES: readonly string[] = [
	'fill',
	'stroke',
	'clip-path',
	'mask',
	'marker-start',
	'marker-mid',
	'marker-end',
	'filter',
	'cursor',
]

/** Attributes that are rejected with a specific rule (loading, submitting, navigating or embedding vectors). */
export const FORBIDDEN_ATTRIBUTES: readonly string[] = [
	'srcset',
	'ping',
	'background',
	'poster',
	'action',
	'formaction',
	'srcdoc',
	'formmethod',
	'formtarget',
	'manifest',
	'codebase',
	'archive',
	'data',
	'dynsrc',
	'usemap',
	'longdesc',
	'imagesrcset',
	'integrity',
]

/** Which URL rule applies to which attribute: `tag attribute` (qualified name) → slot. */
export const URL_ATTRIBUTES: Readonly<Record<string, 'link' | 'image' | 'fragment'>> = {
	'html:a href': 'link',
	'html:img src': 'image',
	'svg:image href': 'image',
	'svg:image xlink:href': 'image',
	'svg:use href': 'fragment',
	'svg:use xlink:href': 'fragment',
}

export const LINK_TARGETS: readonly string[] = ['_blank']
export const LINK_REL_TOKENS: readonly string[] = ['noopener', 'noreferrer', 'nofollow']
export const BUTTON_TYPES: readonly string[] = ['button']
export const IMG_LOADING: readonly string[] = ['lazy', 'eager']
export const IMG_DECODING: readonly string[] = ['async', 'sync', 'auto']

/** Markers that the import writes into fragments and that the manifest must account for. */
export const MARKER_ATTRIBUTES = {
	kopiertext: 'data-kopiertext',
	interaktiv: 'data-interaktiv',
	quiz: 'data-quiz',
	video: 'data-video',
} as const

// --- URLs ---------------------------------------------------------------------------------------------------------

/** Schemes that run script when navigated to. */
export const SCRIPT_SCHEMES: readonly string[] = ['javascript', 'vbscript', 'livescript', 'mocha']
/** Schemes of links (`a href`). Absolute only: `http:foo` would be resolved against the page. */
export const LINK_URL = /^https?:\/\/[^\s"'<>\\]+$/i
export const MAIL_URL = /^mailto:[^\s"'<>\\]+$/i
/** Images as data URLs: the only data URLs allowed, never in a place that navigates. */
export const DATA_IMAGE_URL =
	/^data:image\/(?:png|jpeg|gif|webp|svg\+xml)(?:;[a-z0-9=_.+-]+)*,[^\u0000-\u001f\u007f"<>\\]*$/i
export const FRAGMENT_URL = /^#[A-Za-z0-9_.:-]*$/
/** Documents of a pack that a link may point to; all are served as downloads or plain text, never as HTML or SVG. */
export const LINK_PACK_FOLDER = 'docs/'
export const LINK_PACK_EXTENSIONS: readonly string[] = ['csv', 'txt', 'xlsx', 'pdf', 'json', 'md']

// --- CSS ----------------------------------------------------------------------------------------------------------

/** At-rules allowed in slide CSS (design). `@font-face` and `@import` are rejected; fonts come from the board. */
export const CSS_AT_RULES: readonly string[] = [
	'media',
	'supports',
	'keyframes',
	'container',
	'layer',
]
/** At-rules with their own rule name; every other at-rule is `css-at-rule-forbidden`. */
export const CSS_AT_RULE_RULES: Readonly<Record<string, string>> = {
	import: 'css-import',
	'font-face': 'css-font-face',
	namespace: 'css-namespace',
}
/** Functions that load a resource without `url()`, or run code. */
export const CSS_FORBIDDEN_FUNCTIONS: readonly string[] = [
	'image-set',
	'-webkit-image-set',
	'image',
	'cross-fade',
	'-webkit-cross-fade',
	'element',
	'-moz-element',
	'paint',
	'src',
	'-moz-image-rect',
	'-webkit-canvas',
	'expression',
]

// --- Limits (design C.4) ------------------------------------------------------------------------------------------

export const MAX_FRAGMENT_BYTES = 512 * 1024
export const MAX_FRAGMENT_ELEMENTS = 20_000
/** Browsers stop at 512 open elements; real slides need far fewer (maximum measured: see tests/content). */
export const MAX_FRAGMENT_DEPTH = 128
/** Attributes on one element. Real slides stay far below; parse5 needs quadratic time for the attributes of one tag. */
export const MAX_ATTRIBUTES_PER_ELEMENT = 64
/** Findings kept per file; the report then ends with one `too-many-findings`. */
export const MAX_FINDINGS_PER_FILE = 100
/** `<` characters in one fragment: every element has at most an opening and a closing tag, plus comments. */
export const MAX_FRAGMENT_TAG_OPENERS = 2 * MAX_FRAGMENT_ELEMENTS + 10_000
/** Default time budget of one check in milliseconds (`maxMs`). */
export const DEFAULT_CHECK_MS = 2000
