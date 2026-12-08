// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BoardEditorProvider } from '../editor/context'
import { setup } from '../editor/test-utils'
import { UploadPlatzhalter } from './UploadPlatzhalter'
import { uploadsFor } from './uploads'

afterEach(cleanup)

describe('UploadPlatzhalter', () => {
	it('zeigt Name und Fortschritt, bei Fehler die Meldung, und verschwindet beim Entfernen', () => {
		const { editor } = setup()
		const uploads = uploadsFor(editor)
		const { container } = render(
			<BoardEditorProvider editor={editor}>
				<UploadPlatzhalter />
			</BoardEditorProvider>,
		)
		expect(container.querySelector('[data-testid="upload-platzhalter"]')).toBeNull()
		let id = ''
		act(() => {
			id = uploads.start({ name: 'Teilnehmerliste März.csv', at: { x: 500, y: 400 }, w: 960 })
		})
		const el = () => container.querySelector<HTMLElement>('[data-testid="upload-platzhalter"]')!
		expect(el().getAttribute('data-zustand')).toBe('vorbereiten')
		expect(el().textContent).toContain('Teilnehmerliste März.csv')
		expect(el().textContent).toContain('Wird vorbereitet')
		act(() => uploads.fortschritt(id, 0.42))
		expect(el().getAttribute('data-zustand')).toBe('laedt')
		expect(el().getAttribute('data-anteil')).toBe('42')
		expect(el().textContent).toContain('Wird hochgeladen … 42 %')
		act(() => uploads.fehler(id, 'Das ging schief.'))
		expect(el().getAttribute('data-zustand')).toBe('fehler')
		expect(el().textContent).toContain('Das ging schief.')
		act(() => uploads.entferne(id))
		expect(container.querySelector('[data-testid="upload-platzhalter"]')).toBeNull()
	})
})
