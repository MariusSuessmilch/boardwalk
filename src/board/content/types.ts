/**
 * Content-Vertrag des eigenen Boards (Spec: docs/superpowers/specs/2026-10-14-eigenes-whiteboard-design.md).
 *
 * Der Content-Import (scripts/board-content/) erzeugt `public/board-content/<modul>/manifest.json`
 * in diesem Format. Board-Koordinaten sind Miro-Koordinaten 1:1 (linke obere Ecke).
 */

/** Rechteck. In `ContentFrame` absolut auf der Seite, in Links und Elementen frame-lokal. */
export interface Box {
	x: number
	y: number
	w: number
	h: number
}

export interface ContentCourse {
	order: number
	guide: 'none' | 'staff' | 'public'
	rootFolder?: true
	default?: true
}

export interface BoardContentManifest {
	version: 1
	modul: string
	quelle: {
		repo: string
		commit: string
		boardAbgeglichenAm: string
		importiertAm: string
	}
	page: { id: string; name: string }
	/**
	 * What the course index (`server/board-content/courses.json`) needs besides the name (`page.name`): written by the
	 * import from the course configuration. `rootFolder`: the boards of this course live directly in the room folder;
	 * `default`: the course of users without `modul`. Absent in packs imported before the index existed.
	 */
	course?: ContentCourse
	/** Sortiert nach Gruppe (tag01 … tag10, cowork), innerhalb der Gruppe nach Ordnernummer (Kursreihenfolge). */
	frames: ContentFrame[]
	/** Pfeile zwischen Frames (Miro-Verbinder), z. B. an der Weiche in Tag 2. */
	verbinder?: ContentVerbinder[]
	/**
	 * Folgen von Paarfolien (zwei Wege untereinander) aus `board.json` der Quelle (`wege`, abgeleitet von
	 * `tools/kursboard_layout.py`): Das Board zeichnet davor die Weiche, danach die Zusammenführung und dazwischen die
	 * Spuren (`src/board/react/wege.ts`). Fehlt ohne Paarfolien.
	 */
	wege?: ContentWeg[]
	/**
	 * Anzeigenamen der Gruppen (`gruppenNamen` in `board.json`), z. B. { tour: 'Tour', build: 'Build your own' }: Folienliste,
	 * Navigation und Leitfaden zeigen sie statt des abgeleiteten Namens ('tag01' → 'Tag 1'). Fehlt ohne Angabe.
	 */
	gruppenNamen?: Record<string, string>
	/**
	 * Eigene Schriften des Moduls (`schriften` in `board.json`, @font-face-Regeln einer Datei der Quelle): Das Board legt sie
	 * als @font-face in die Seite (im Fragment fallen @font-face-Regeln weg) und gibt sie interaktiven Bereichen als
	 * data:-URL mit. Fehlt bei Modulen, die nur die Schriften des Installations-Themes oder der Engine nutzen.
	 */
	schriften?: ContentSchrift[]
	/**
	 * Öffentlicher Trainer-Leitfaden (`leitfadenOeffentlich: true` in `board.json`): Der Leitfaden ist Teil des Kursinhalts
	 * und liegt als Datei im Paket; jede Rolle auf einem Board dieses Kurses darf ihn öffnen. Fehlt bei Kursen, deren
	 * Leitfaden nur Staff sieht (Route `GET /board/leitfaden/<modul>`).
	 */
	leitfaden?: ContentLeitfaden
}

/** Verweis auf den öffentlichen Leitfaden im Paket; die Datei hat das Format `LeitfadenDatei`. */
export interface ContentLeitfaden {
	oeffentlich: true
	/** z. B. '/board-content/demo/leitfaden-oeffentlich.json' (im eingefrorenen Stand '/board/inhalt/<stand>/…'). */
	url: string
}

/** Eine @font-face-Regel einer Modulschrift; die Datei liegt unter `public/` und wird von dort ausgeliefert. */
export interface ContentSchrift {
	/** font-family, z. B. 'Atkinson Hyperlegible Next'. */
	familie: string
	/** Adresse der Schriftdatei auf dem Board, z. B. '/fonts-ofl/atkinson-hyperlegible-next/…-latin-400-normal.woff2'. */
	url: string
	/** font-weight, z. B. '400' oder '200 800'. */
	gewicht: string
	/** font-style; ohne Angabe 'normal'. */
	stil?: string
	/** unicode-range; ohne Angabe alle Zeichen. */
	bereich?: string
}

/** Eine Folge von Paarfolien: oben und unten je eine Spur, davor die Weiche, danach die Zusammenführung. */
export interface ContentWeg {
	/** `ContentFrame.id` der Folie vor der Weiche; fehlt am Anfang einer Zeile. */
	vor?: string
	/** `ContentFrame.id` der ersten gemeinsamen Folie danach; fehlt am Ende einer Zeile. */
	nach?: string
	oben: ContentSpur
	unten: ContentSpur
}

/** Eine Spur einer Folge, Name und Farben aus der Wegmarke ihrer Folien (fehlen ohne Wegmarke). */
export interface ContentSpur {
	/** `ContentFrame.id` der Folien in Reihenfolge, oben und unten gleich viele. */
	frames: string[]
	/** Name des Wegs, z. B. „Weg Festanstellung“: Beschriftung des Pfeils an der Weiche. */
	weg?: string
	/** Farbe des Wegs (Hintergrund der Wegmarke): Pfeile und Beschriftung. */
	farbe?: string
	/** Schriftfarbe der Wegmarke: Text der Beschriftung. */
	schrift?: string
}

export interface ContentFrame {
	/** 'frame:<miroFrameId>' — stabil, Arbeits-Shapes verweisen per parentId darauf. */
	id: string
	miroFrameId: string
	/** Ordner der Folie relativ zum Modul, z. B. 'tag01/05-checkin'. */
	folie: string
	/** ASCII-Slug, z. B. 'tag01-05-checkin'. */
	slug: string
	gruppe: string
	titel: string
	x: number
	y: number
	w: number
	h: number
	slide: ContentSlide
	links: ContentLink[]
	kopiertexte: ContentDoc[]
	elemente: ContentElement[]
	/**
	 * Interaktive Bereiche der Folie (`data-interaktiv` in `folie.html`): Im Folien-HTML trägt der Bereich
	 * `data-interaktiv="<nr>"`, sein Knopf `data-interaktiv-start` startet die Datei `url` in einem abgeschotteten iframe.
	 * Fehlt bei Folien ohne.
	 */
	interaktiv?: ContentInteraktiv[]
	/**
	 * Quiz-Bereiche der Folie (`data-quiz` in `folie.html`): Über dem Bereich liegt die Quiz-Karte, die Fragen stehen in
	 * `url`. Fehlt bei Folien ohne.
	 */
	quiz?: ContentQuiz[]
	/**
	 * Erklärvideos (abgenommene Bausteine des Onlinekurses), die über diesem Frame liegen: Er ist die erste ihrer
	 * Folien. Fehlt bei Frames ohne.
	 */
	videos?: ContentVideo[]
	/** Videos that play in an area of the slide itself (`data-video` in `folie.html`). Missing on slides without. */
	slideVideos?: ContentSlideVideo[]
	/**
	 * Board-lokale Zusatzfolie aus `content-lokal/<modul>/` (nicht aus den Kursunterlagen): `id` ist
	 * 'frame:lokal-<name>', ohne Miro-Frame und ohne Trainer-Leitfaden. Fehlt bei Folien der Quelle.
	 */
	lokal?: true
}

export interface ContentSlide {
	/** URL des Shadow-DOM-Fragments, z. B. '/board-content/<kurs>/slides/<slug>.html'. */
	html: string
	/** URL des Vorschaubilds (WebP, 480 px breit). */
	thumb: string
	/** URL des kleinen Vorschaubilds (WebP, 160 px breit) für winzige Frames; fehlt bei älteren Importen. */
	thumbSmall?: string
	/** Logisches Folienmaß aus <meta name="folie-mass">, z. B. 1200 × 900. */
	width: number
	height: number
}

export type LinkLage = 'auf' | 'unter' | 'fuss'

export interface ContentLink {
	url: string
	label: string
	lage: LinkLage
	/** Frame-lokal; fehlt, wenn die Lage nur aus `lage` folgt. */
	box?: Box
	herkunft: 'quelle' | 'miro'
	/**
	 * Kennung des Miro-Textfelds, aus dem der Link stammt. Links mit gleicher Kennung stehen in einem Feld
	 * und werden zusammen dargestellt (eine Pille, Links durch „·“ getrennt).
	 */
	feld?: string
}

export interface ContentDoc {
	titel: string
	/**
	 * URL der Textdatei, z. B. '/board-content/<kurs>/docs/<slug>-1.txt'; bei einer Datei zum Herunterladen die Datei
	 * selbst mit ihrer Endung, z. B. '/board-content/<kurs>/docs/<slug>-2.csv'.
	 */
	url: string
	herkunft: 'quelle' | 'miro'
	/**
	 * 'text': Kopiertext (Karte mit Panel und „Kopieren“). 'datei': Datei zum Herunterladen (`kursboard-datei` im Kopf der
	 * Folie): Karte mit „Herunterladen“, kein Panel, der Inhalt wird nicht vorab geladen. Ohne Angabe 'text'.
	 */
	art?: 'text' | 'datei'
	/** Nur `art: 'datei'`: Name, unter dem der Browser die Datei speichert (Name in der Quelle, z. B. 'kunden.csv'). */
	dateiname?: string
	/** Nur `art: 'datei'`: Größe in Bytes. */
	bytes?: number
	/** Schreibweise des Texts: Miro-Docs sind Markdown, Kopiertexte der Quelle reiner Text. Ohne Angabe 'text'. */
	format?: 'text' | 'markdown'
	/**
	 * Steht der Text als Box auf der Folie (`data-miro="code"`), trägt das Element im Folien-HTML
	 * `data-kopiertext="<anker>"`: Dort sitzt das Kopier-Symbol, eine Karte unter dem Frame entfällt. Der Wert ist die
	 * Nummer des Kopiertexts im Frame (1-basiert, wie in `docs/<slug>-<n>.txt`). Fehlt bei Dateien und Miro-Docs.
	 */
	anker?: number
}

/**
 * Interaktiver Bereich einer Folie: freigegebener Inhalt aus der Quelle (nicht von Teilnehmenden). Die Datei ist eine
 * eigenständige HTML-Seite ohne eingebundene Dateien; das Board lädt sie erst beim Klick auf „Spielen“ und zeigt sie
 * nur bei dieser Person, in einem iframe mit `sandbox="allow-scripts"` und einer Content-Security-Policy ohne Netz.
 */
export interface ContentInteraktiv {
	/** Nummer im Frame (1-basiert), so auch `data-interaktiv="<nr>"` im Folien-HTML. */
	nr: number
	titel: string
	/** URL der HTML-Datei, z. B. '/board-content/<kurs>/interaktiv/<slug>-1.html'. */
	url: string
	/**
	 * Weitere Dateien (`data-interaktiv-dateien`, aus `build/` der Quelle, nicht im Git), die das Board auf Bitte der Datei
	 * lädt und ihr als ArrayBuffer hereingibt; mit ihnen erlaubt die Policy 'wasm-unsafe-eval'. Fehlt bei Bereichen ohne.
	 */
	dateien?: ContentInteraktivDatei[]
	/** Esc gehört der Datei (`data-interaktiv-esc="spiel"`, z. B. das Menü eines Spiels) und beendet im iframe nicht. */
	escImSpiel?: true
}

export interface ContentInteraktivDatei {
	/** Name, unter dem die Datei sie bekommt, z. B. 'doom.wasm'. */
	name: string
	/** z. B. '/board-content/<kurs>/interaktiv/<slug>-1/doom.wasm' (nicht im Git, siehe CLAUDE.md). */
	url: string
	/** Größe beim Import; fehlt, wenn die Datei beim Import nicht da war (dann zeigt die Folie ihren Hinweis). */
	bytes?: number
}

/** Quiz-Bereich einer Folie; Schlüssel im Kurs-Dokument ist `${frame.id}#${nr}`. */
export interface ContentQuiz {
	/** Nummer im Frame (1-basiert), so auch `data-quiz="<nr>"` im Folien-HTML. */
	nr: number
	/** `titel` aus quiz.json. */
	titel: string
	/** z. B. '/board-content/<kurs>/quiz/<slug>-1.json' (bereinigte Datei). */
	url: string
	/** 12 Hex: SHA-256 von JSON.stringify(kanonischeQuizDatei(datei)). */
	hash: string
	/** Zahl der Fragen. */
	anzahl: number
	/** Lage des Bereichs, frame-lokal in Board-Einheiten. */
	box: Box
	/** `--module-accent` der Folie als `#rrggbb` (klein); fehlt, wenn die Folie keinen setzt. */
	akzent?: string
	/** `--module-accent-dark` der Folie als `#rrggbb` (klein); fehlt wie `akzent`. */
	akzentDunkel?: string
}

export interface QuizFrage {
	frage: string
	antworten: [string, string, string, string]
	richtig: 0 | 1 | 2 | 3
	begruendung: string
}

/** Fragedatei `quiz.json` neben `folie.html`. */
export interface QuizDatei {
	titel: string
	fragen: QuizFrage[]
}

/** Video in an area of the slide: either a file of the pack (`url`) or a player of YouTube or Google Drive (`embed`). */
export interface ContentSlideVideo {
	/** Number in the frame (from 1), also `data-video="<nr>"` in the slide HTML. */
	nr: number
	title: string
	/** e.g. '/board-content/<course>/videos/<slug>-1.mp4' */
	url?: string
	/** Address of the player, loaded only after a click (`isVideoPlayerUrl`). */
	embed?: string
	/** Subtitles (WebVTT), only with `url`. */
	subtitles?: string
	/** Area in the frame, in board units. */
	box: Box
}

/** Erklärvideo eines Onlinekurs-Bausteins, gebaut und abgenommen in der Quelle (`build/video/<modul>/<baustein>/`). */
export interface ContentVideo {
	/** Ordner des Bausteins, z. B. '02-marktpositionierung'. */
	baustein: string
	/** Titel aus dem Skript, z. B. 'Marktpositionierung: Kette und Profil mit Unterbau'. */
	titel: string
	/** Länge in Sekunden. */
	laenge: number
	/** URL des MP4, z. B. '/board-content/<kurs>/videos/<baustein>.mp4' (nicht im Git, siehe CLAUDE.md). */
	video: string
	/** URL des Standbilds (WebP). */
	poster: string
	/** URL der Untertitel (WebVTT, deutsch). */
	untertitel: string
	/** Seitenverhältnis aus dem Standbild, z. B. 1920 × 1080. */
	breite: number
	hoehe: number
	/** Folienordner des Bausteins in Reihenfolge (relativ zum Modul), z. B. ['tag01/10-marktpositionierung', …]. */
	folien: string[]
}

export interface ContentElement {
	art: 'text' | 'form' | 'bild'
	/** Frame-lokal. */
	box: Box
	/** URL der Bilddatei (nur `art: 'bild'`), z. B. '/board-content/<kurs>/assets/miro/<datei>'. */
	src?: string
	text?: string
	/** Miro-Formname, z. B. 'rectangle', 'round_rectangle', 'circle'. */
	form?: string
	/** CSS-nahe Stilangaben, z. B. { fill: '#212121', color: '#fff', fontSize: '24' }. */
	stil?: Record<string, string>
	/** Links, die im Text des Elements stecken. */
	links?: { url: string; label: string }[]
}

export type FrameSeite = 'oben' | 'unten' | 'links' | 'rechts'

/** Endpunkt eines Verbinders: die Mitte einer Seite des Frames. */
export interface VerbinderEnde {
	/** `ContentFrame.id`, z. B. 'frame:<miroFrameId>'. */
	frameId: string
	seite: FrameSeite
}

/** Pfeil von einem Frame zum nächsten, in Weltkoordinaten aus den beiden Frames errechnet. */
export interface ContentVerbinder {
	von: VerbinderEnde
	nach: VerbinderEnde
	/** Beschriftung, mittig auf dem Pfeil. */
	label?: string
	/** Miro-Stilangaben, z. B. { stroke: '#db73a6', strokeWidth: '4.0', shape: 'elbowed', arrow: 'end' }. */
	stil?: Record<string, string>
}

/**
 * Trainer-Leitfaden eines Moduls: je Folie Ablauf und Hinweise für Trainer und Freelancer, aus dem Trainerhandbuch
 * der Quelle (`build/<modul>/tagNN.html`, `cowork.html`). Der Content-Import schreibt ihn nach
 * `server/board-content/<modul>/leitfaden.json` (nie unter `public/`, nie ins Client-Bundle); ausgeliefert wird er
 * nur an Staff über `GET /board/leitfaden/<modul>`.
 */
export interface LeitfadenDatei {
	version: 2
	modul: string
	quelle: {
		repo: string
		/** HEAD der Quelle beim Import; das Handbuch selbst ist dort nicht versioniert. */
		commit: string
		/** Ordner des Handbuchs relativ zur Quelle, z. B. 'build/<kurs>'. */
		handbuch: string
		/** Erzeugungszeit dieser Datei. */
		importiertAm: string
		/** Je Kapiteldatei SHA-256 über den daraus extrahierten Inhalt, z. B. { 'tag01.html': '…' }. */
		dateien: Record<string, string>
	}
	/** In Kursreihenfolge wie `BoardContentManifest.frames`. */
	folien: LeitfadenFolie[]
}

/** Angabe aus dem Kopf des Handbuchs (außer Format und Frame), z. B. „Dauer ~3 Min. · Vorschlag“. */
export interface LeitfadenAngabe {
	/** z. B. 'Dauer', 'Aufgabe erklären', 'Übung mit Trainerbetreuung', 'wiederkehrend', 'Pfad A · Mail'. */
	label: string
	/** Hervorgehobener Wert, z. B. '~3 Min.' oder 'ab 14:00'; fehlt bei reinen Kennzeichnungen. */
	wert?: string
	/** Rest nach dem Wert, z. B. 'vor 13:00' oder 'in 3 Abschnitten'. */
	zusatz?: string
	/** Im Handbuch mit „· Vorschlag“ gekennzeichnet: Der Trainer darf es anders legen. */
	vorschlag: boolean
}

export interface LeitfadenFolie {
	/** `ContentFrame.id`, z. B. 'frame:3458764678670236990'. */
	frameId: string
	/** Folienordner, z. B. 'tag01/05-checkin'. */
	folie: string
	gruppe: string
	/** Anzeigename der Gruppe aus `gruppenNamen` des Manifests; fehlt, dann gilt der Schlüssel der Gruppe (layout.ts, `gruppenName`). */
	gruppenName?: string
	/** Nummer der Folie im Kurstag laut Handbuch, z. B. '5', '15A' oder 'T' (Theke). */
	nr: string
	titel: string
	/** Arbeitsform, z. B. 'Übung + Plenum'; leer, wenn das Handbuch keine nennt. */
	format: string
	/** Zeit- und Ablaufangaben in der Reihenfolge des Handbuchs, z. B. Dauer, Übung ab 14:00, wiederkehrend. */
	angaben: LeitfadenAngabe[]
	/**
	 * Bereinigtes HTML (Ziel / Kernbotschaft, So führst du durch, Darauf kommt es an, Material & Links,
	 * Überleitung): Tags nur aus der Allowlist des Imports, Links nur http(s).
	 */
	html: string
}

/**
 * Einmaliger, lesender Abzug der nativen Miro-Elemente in den Frames des Template-Boards.
 * Datei: scripts/board-content/miro-elemente.<modul>.json. Der Import führt ihn mit den Quellen zusammen.
 */
export interface MiroElementeAbzug {
	board: string
	gelesenAm: string
	frames: {
		miroFrameId: string
		/** Native Elemente im Frame, ohne das Folienbild selbst (board.json → bild.item). */
		elemente: (ContentElement & { miroId: string })[]
		/** Link-Felder (Textfelder mit Links), frame-lokal. */
		links: { miroId: string; box: Box; text: string; links: { url: string; label: string }[] }[]
		/** Miro-Docs unter dem Frame (Kopiertexte), mit Überschrift und – falls lesbar – Text. */
		docs: { miroId: string; titel: string; text?: string }[]
	}[]
}
