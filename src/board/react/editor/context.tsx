import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'
import type { BoardEditor } from './BoardEditor'
import type { EditorState } from './types'

const EditorContext = createContext<BoardEditor | null>(null)

export function BoardEditorProvider({
	editor,
	children,
}: {
	editor: BoardEditor
	children: ReactNode
}) {
	return <EditorContext.Provider value={editor}>{children}</EditorContext.Provider>
}

/** Der Editor des Boards (für Komponenten unterhalb von BoardEditorProvider). */
export function useBoard(): BoardEditor {
	const editor = useContext(EditorContext)
	if (!editor) throw new Error('useBoard() außerhalb von BoardEditorProvider')
	return editor
}

/**
 * Ausgewählter Wert aus dem UI-Zustand; neu gerendert wird nur, wenn sich der Wert ändert. Der Selektor muss
 * stabile Werte liefern (Felder des Zustands, Primitive), keine neu gebauten Arrays/Objekte.
 */
export function useEditorState<T>(selector: (state: EditorState, editor: BoardEditor) => T): T {
	const editor = useBoard()
	return useSyncExternalStore(editor.subscribe, () => selector(editor.state, editor))
}

/** Version des Arbeitsinhalts: rendert bei jeder Shape-Änderung neu (für Ebenen, die Shapes zeichnen). */
export function useShapesVersion(): number {
	const editor = useBoard()
	return useSyncExternalStore(editor.subscribeShapes, editor.getShapesVersion)
}
