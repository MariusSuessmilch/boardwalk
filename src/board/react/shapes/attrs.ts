/** Gemeinsame Daten-Attribute der Wurzel einer Shape (Treffer im DOM, Editiermodus, Radierer, Auswahl). */
export function shapeAttrs(id: string, editing: boolean, erasing?: boolean, selected?: boolean) {
	return {
		'data-shape-id': id,
		'data-editing': editing ? '' : undefined,
		'data-erasing': erasing ? '' : undefined,
		'data-selected': selected ? '' : undefined,
	}
}
