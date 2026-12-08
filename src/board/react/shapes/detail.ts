import { SHAPE_DETAIL_BATCH, SHAPE_SIMPLE_HYSTERESIS } from '../constants'

/**
 * Detailstufe je Shape (voll oder vereinfacht, `SHAPE_SIMPLE_PX`) mit Hysterese und gestaffeltem Wechsel. Beim
 * Reinzoomen über die Schwelle würden sonst alle Notes im Bild im selben Bild zu vollen DOM-Notes (mit 3.000 Notes
 * rund 1.300 auf einmal: 50 ms Skript plus 100 ms Stil, Layout und Malen in einem Bild). Gestaffelt werden je Bild
 * höchstens `SHAPE_DETAIL_BATCH` Shapes voll, die übrigen bleiben bis dahin vereinfacht. Der Wechsel zu
 * „vereinfacht“ (Aushängen) ist billig und geschieht sofort.
 */

/**
 * Soll die Shape vereinfacht gezeichnet werden? `size` ist ihre Bildschirmgröße (px, längere Seite), `limit` die
 * Schwelle ihres Typs. Hysterese: Eine volle Shape wird erst unter `limit × SHAPE_SIMPLE_HYSTERESIS` vereinfacht,
 * eine vereinfachte erst ab `limit` wieder voll. `wasSimple` = bisherige Darstellung (`undefined` = neu).
 */
export function wantSimple(size: number, limit: number, wasSimple: boolean | undefined): boolean {
	return size < (wasSimple === false ? limit * SHAPE_SIMPLE_HYSTERESIS : limit)
}

export interface DetailItem {
	id: string
	/** Zielstufe (`wantSimple`) */
	simple: boolean
	/** Wechselt sofort, zählt nicht gegen das Budget (z. B. die bearbeitete Shape) */
	force?: boolean
	/**
	 * Reihenfolge bei knappem Budget: kleiner zuerst (z. B. Abstand des Frames zur Bildmitte); bei Gleichstand die
	 * Reihenfolge in `items`. Shapes desselben Frames mit gleicher Priorität wechseln so zusammen, das hält die
	 * neu zu rasternde Fläche je Bild klein.
	 */
	priority?: number
}

export interface DetailStage {
	/** Darstellung je ID in diesem Bild (true = vereinfacht) */
	simple: Map<string, boolean>
	/** So viele Shapes warten noch auf ihren Wechsel (dann im nächsten Bild weiter) */
	pending: number
}

/**
 * Nächster Darstellungsstand aus dem bisherigen (`shown`; übernommen werden nur die IDs aus `items`) und den
 * Zielen. Wechsel zu „voll“ (auch neue Shapes) höchstens `budget` je Aufruf, bei Knappheit nach `priority`; der
 * Wechsel zu „vereinfacht“ sofort.
 */
export function stageDetail(
	items: readonly DetailItem[],
	shown: ReadonlyMap<string, boolean>,
	budget: number = SHAPE_DETAIL_BATCH,
): DetailStage {
	const simple = new Map<string, boolean>()
	const waiting: DetailItem[] = []
	for (const item of items) {
		const was = shown.get(item.id)
		if (item.force || item.simple || was === false) {
			simple.set(item.id, item.simple)
		} else {
			// Bis zum Wechsel bleibt die Shape vereinfacht (auch neue).
			simple.set(item.id, true)
			waiting.push(item)
		}
	}
	if (waiting.length > budget) waiting.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
	const now = waiting.slice(0, budget)
	for (const item of now) simple.set(item.id, item.simple)
	return { simple, pending: waiting.length - now.length }
}
