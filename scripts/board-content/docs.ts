/**
 * Copy texts and downloadable files of a slide as entries of the manifest (`ContentFrame.kopiertexte`) plus the files
 * that go into the output folder (`docs/<slug>-<n>.txt`, `docs/<slug>-<n><ext>`). Extra copy texts that an adapter
 * merges in later (adapter.ts, `mergeFrames`) continue the numbering after these.
 */
import { extname } from 'node:path'
import type { ContentDoc } from '../../src/board/content/types'
import type { Datei, Kopiertext } from './marken'

export interface DocDatei {
	/** Path relative to the course's output folder, e.g. 'docs/<slug>-3.txt'. */
	datei: string
	text: string
}

/** Path of a copy text file (or of a downloadable file with its extension) relative to the output folder. */
export function docDatei(slug: string, nummer: number, endung = '.txt'): string {
	return `docs/${slug}-${nummer}${endung}`
}

/** A downloadable file that the import copies byte for byte into the output folder. */
export interface DateiKopie {
	/** Path relative to the course's output folder, e.g. 'docs/<slug>-2.csv'. */
	datei: string
	/** Absolute path in the source. */
	quelle: string
}

/**
 * Manifest entries (`ContentFrame.kopiertexte`) for the copy texts and files of one slide, with what goes into the
 * output folder for them: copy texts as text in docs/<slug>-<n>.txt, downloadable files unchanged in
 * docs/<slug>-<n><ext> (extension in lower case). n is the position in the list (1-based), so every name stays unique
 * and `anker` matches the number.
 */
export function docEintraege(
	texte: (Kopiertext | Datei)[],
	slug: string,
	basisUrl: string,
): { docs: ContentDoc[]; texte: DocDatei[]; kopien: DateiKopie[] } {
	const textDateien: DocDatei[] = []
	const kopien: DateiKopie[] = []
	const docs = texte.map((doc, i): ContentDoc => {
		if (doc.art === 'datei') {
			const datei = docDatei(slug, i + 1, extname(doc.dateiname).toLowerCase())
			kopien.push({ datei, quelle: doc.pfad })
			return {
				titel: doc.titel,
				url: basisUrl + datei,
				herkunft: 'quelle',
				art: 'datei',
				dateiname: doc.dateiname,
				bytes: doc.bytes,
			}
		}
		const datei = docDatei(slug, i + 1)
		textDateien.push({ datei, text: doc.text })
		return {
			titel: doc.titel,
			url: basisUrl + datei,
			herkunft: 'quelle',
			format: 'text',
			...(doc.anker ? { anker: doc.anker } : {}),
		}
	})
	return { docs, texte: textDateien, kopien }
}
