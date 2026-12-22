import type { ShapeType } from '../core'

/** Darstellung: Schwellen und Maße (Bildschirmwerte in CSS-px, Board-Werte in Seiten-Einheiten). */

/** Frame-Breite auf dem Bildschirm, ab der das HTML statt des Vorschaubilds gezeigt wird. */
export const LOD_HTML_UP = 360
/** Darunter fällt ein Frame mit HTML zurück aufs Vorschaubild (Hysterese). */
export const LOD_HTML_DOWN = 300
/**
 * In einem schmalen Fenster (Smartphone hochkant) reicht dieser Anteil der Fensterbreite: Die eingepasste Folie ist dort
 * nur rund 300 px breit und braucht trotzdem ihre Knöpfe (Kopieren, Übung starten), die nur das HTML hat.
 */
export const LOD_HTML_WINDOW_SHARE = 0.65

/** Frame-Breite auf dem Bildschirm, unter der das kleine Vorschaubild (160 px, `thumbSmall`) reicht. */
export const THUMB_SMALL_PX = 150

/**
 * Keep-alive: So viele Frames bleiben nach dem Culling eingehängt (unsichtbar, LRU), statt bei jedem Wiederkehren
 * neu aufgebaut zu werden (nativer Speicher wächst sonst mit jedem Neuaufbau). Die Übersicht hängt ohnehin alle
 * Frames eines Moduls (149) ein; die Grenze schützt größere Seiten.
 */
export const FRAME_KEEP_ALIVE = 200
/**
 * So viele Folien behalten ihr HTML im Shadow Root (versteckt, LRU), nachdem sie aufs Vorschaubild zurückfallen.
 * Folien-HTML ist klein (Automation-Modul: 151 Folien, 1,5 MB), versteckt kostet es nur DOM; mit einem ganzen
 * Modul im Speicher wächst beim Hin- und Herklicken nichts mehr nach (mem-cycles: PartitionAlloc flach statt
 * +3,7 MB je Zyklus bei 32).
 */
export const HTML_KEEP_ALIVE = 160
/** So viele Folienbilder hält `images` (fragments.ts) fest, damit wiederkehrende Folien dieselbe Bild-ID behalten. */
export const IMAGE_KEEP_ALIVE = 400

/** Gerendert wird, was das Bild plus diesen Rand (Anteil der Bildgröße je Seite) schneidet. */
export const CULL_MARGIN = 0.5
/** HTML bleibt, solange der Frame das Bild plus diesen Rand schneidet (Hysterese beim Verlassen). */
export const HTML_KEEP_MARGIN = 0.25

/** So lange (ms) wartet eine Folie höchstens auf ihre Bilder, bevor sie das Vorschaubild ablöst. */
export const IMAGE_WAIT_MS = 200

/** Höchstzahl gecachter Fragment-Texte. */
export const FRAGMENT_CACHE_SIZE = 24

/**
 * Bildschirmgröße (CSS-px, längere Seite), unter der eine Shape vereinfacht gezeichnet wird: Notes als Farbblock
 * ohne Text und Schatten, Bilder nur als Vorschau. Gemessen an der Zoom-Stufe (`zoomStep`), nicht an jedem
 * Kamerabild.
 */
export const SHAPE_SIMPLE_PX: Partial<Record<ShapeType, number>> = {
	note: 28,
	// Notizblock: Block mit Blättern ohne Text und Beschriftung (selten, je ein Element)
	'note-pad': 28,
	// Bilder: Vorschau (400 px) reicht bis 200 CSS-px bei Retina
	image: 200,
	// Datei-Karten und Videos: kleiner nur Kürzel und Name, kein Request, kein Player
	file: 160,
	video: 160,
}
/**
 * Hysterese der Detailstufe: Eine voll gezeichnete Shape wird erst unter `SHAPE_SIMPLE_PX × diesem Faktor`
 * vereinfacht (Notes: 22,4 px, also eine Zoom-Stufe unter der Schwelle), damit Zoomen um die Schwelle nicht hin
 * und her schaltet.
 */
export const SHAPE_SIMPLE_HYSTERESIS = 0.8
/**
 * So viele Shapes wechseln je Bild höchstens ihre Detailstufe, der Rest in den folgenden Bildern (eine volle Note
 * kostet beim Einhängen rund 0,1 ms Rendern plus Rastern; 1.000 auf einmal sind über 150 ms).
 */
export const SHAPE_DETAIL_BATCH = 60

/** Culling/LOD neu berechnen höchstens so oft (ms) während Zoom/Pan. */
export const VIEW_THROTTLE_MS = 100
/** Liegt die letzte Kameraänderung länger zurück (ms), beginnt eine neue Bewegung (sofort auswerten). */
export const MOTION_GAP_MS = 50
/** Ohne Kamerabewegung so lange (ms) → Weltebene wieder scharf rastern. */
export const CAMERA_IDLE_MS = 150

/** Dauer der Navigation zu einem Frame. Ränder beim Einpassen: `fit.ts`. */
export const NAV_ANIMATION_MS = 400

/** Zoom pro Pixel Mausrad (ohne Strg) bzw. Pinch/Strg+Rad. */
export const WHEEL_ZOOM_SPEED = 0.002
export const PINCH_ZOOM_SPEED = 0.01

/** Link-Pillen, in Folien-px (werden mit frame.w / slide.width aufs Board skaliert). */
export const PILL_HEIGHT = 32
export const PILL_INSET = 16
export const PILL_FONT = 13

/** Ab dieser Bewegung (px) ist eine Berührung ein Ziehen statt ein Tippen. */
export const TOUCH_SLOP = 6
/** Zwei Tipps höchstens so weit (ms, px) auseinander sind ein Doppeltipp (wie ein Doppelklick). */
export const DOUBLE_TAP_MS = 400
export const DOUBLE_TAP_SLOP = 30

/**
 * Video-Karte über dem Frame, in Board-Einheiten: so breit wie der Frame, darüber Platz für den Frame-Titel
 * (VIDEO_GAP; der Titel ist bis zu einem Zoom von rund 0,1 zu lesen), Kopf mit Titel und Folien, darunter das Bild.
 */
export const VIDEO_GAP = 320
export const VIDEO_PAD = 56
export const VIDEO_HEAD = 250
/** Breite (CSS-px), in der der Player gesetzt und dann auf die Karte skaliert wird: Die Bedienelemente des Browsers
 * haben feste px-Größen und wären auf 3.000 Board-Einheiten winzig. Bei eingepasster Karte etwa 1:1 auf dem Bildschirm. */
export const VIDEO_PLAYER_WIDTH = 1280

/**
 * Kopiertext- und Datei-Karten unter dem Frame, in Board-Einheiten. Die Karte hat ein Grundmaß (board.css) und wird
 * vergrößert, solange alle Karten einer Folie nebeneinander darunter passen, höchstens um `DOC_MAX_SCALE`: Dann ist ihre
 * Schrift auf einem Laptop ohne Heranzoomen lesbar.
 */
export const DOC_OFFSET_Y = 140
export const DOC_WIDTH = 784
export const DOC_HEIGHT = 240
export const DOC_MAX_SCALE = 1.7
export const DOC_GAP = 100
