import { createContext, useContext } from 'react'
import type { TextEditController } from './controller'

/**
 * The text overrides of the open board (one controller per board connection), or `null` where there are none (tests,
 * the local preview without a course document). The value never changes while the board is open, so a slide does not
 * render again when the edit switch or the shown slide changes; the controller tells the bound slides itself.
 */
export const TextEditContext = createContext<TextEditController | null>(null)

export const useTextEdit = (): TextEditController | null => useContext(TextEditContext)
