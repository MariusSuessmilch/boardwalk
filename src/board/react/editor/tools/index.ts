import type { ToolFactory } from '../types'
import { createArrowTool } from './arrow'
import { createDrawTool } from './draw'
import { createEmojiTool } from './emoji'
import { createEraserTool } from './eraser'
import { createEllipseTool, createRectangleTool } from './geo'
import { createHandTool } from './hand'
import { createLaserTool } from './laser'
import { createNotePadTool, createNoteTool } from './note'
import { createSelectTool } from './select'
import { createTextTool } from './text'

/**
 * Alle Werkzeuge des Editors; in dieser Reihenfolge zeigt sie die Tastenkürzel-Hilfe. Die Werkzeugleiste ordnet
 * selbst (Miro-Reihenfolge, `ToolBar.tsx`). Tasten wie im alten Board; Laser nur für Trainer/Freelancer.
 */
export const defaultTools: readonly ToolFactory[] = [
	createSelectTool,
	createHandTool,
	createNoteTool,
	createNotePadTool,
	createTextTool,
	createDrawTool,
	createRectangleTool,
	createEllipseTool,
	createArrowTool,
	createEraserTool,
	createLaserTool,
	createEmojiTool,
]
