import { useEffect, type RefObject } from 'react'

/**
 * Schließt ein aufgeklapptes Element (Menü, Flyout, Popover) bei Zeiger außerhalb von `ref` oder Escape.
 * Die Zeiger-Phase ist `capture`, damit ein Klick aufs Board das Menü schließt, bevor das Board ihn verarbeitet.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
	useEffect(() => {
		if (!open) return
		const onPointer = (e: PointerEvent) => {
			if (!ref.current?.contains(e.target as Node)) onClose()
		}
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose()
		}
		window.addEventListener('pointerdown', onPointer, true)
		window.addEventListener('keydown', onKey)
		return () => {
			window.removeEventListener('pointerdown', onPointer, true)
			window.removeEventListener('keydown', onKey)
		}
	}, [ref, open, onClose])
}
