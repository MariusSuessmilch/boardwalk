/**
 * Ziele, die ihre Klicks selbst behandeln: laufende Textbearbeitung, Link-Pillen, Kopiertext-Karten, Videos (Bedienelemente
 * des Browsers), Quiz-Karten (auch die Fläche ohne Knopf: sonst legte das Notiz-Werkzeug dort eine Notiz an), Abdeckungen ausgeblendeter Folien (dort darf kein Werkzeug wirken).
 */
export const ownsPointer = (t: EventTarget | null) =>
	t instanceof Element &&
	t.closest('[data-editing], a, button, video, [data-kurs-cover], [data-board-quiz]') !== null
