export { BoardEditor, type BoardEditorOptions, type EditorStyles } from './BoardEditor'
export { BoardEditorProvider, useBoard, useEditorState, useShapesVersion } from './context'
export {
	CLIPBOARD_MARKER,
	CLIPBOARD_MIME,
	installClipboard,
	parseClipboard,
	type ClipboardShape,
} from './clipboard'
export { HANDLES, handlePoint, isCorner } from './resize'
export { defaultTools } from './tools'
export type {
	BoardPointerEvent,
	EditorState,
	KeyInput,
	PointerInput,
	ResizeHandle,
	Tool,
	ToolFactory,
} from './types'
