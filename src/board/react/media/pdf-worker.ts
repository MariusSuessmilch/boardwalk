/**
 * Einstieg des pdf.js-Workers (eigener Thread, per `?worker&url` gebündelt): Der Worker-Code von pdfjs-dist hängt
 * sich beim Laden selbst an den Port des Workers. Parsen und Vorbereiten der Seiten laufen damit nicht mehr im
 * Hauptthread (vorher Fake-Worker über globalThis.pdfjsWorker).
 */
import 'pdfjs-dist/build/pdf.worker.min.mjs'
