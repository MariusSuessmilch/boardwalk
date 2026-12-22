/**
 * server/language.ts: language of the texts the server sends to people (error messages, the invite pages).
 *
 * The browser names its choice in the cookie `board-language` (src/i18n.ts); without one the default of the
 * installation counts (`BOARD_LANGUAGE`, `en` or `de`), then English. `languageMiddleware` keeps the language for the
 * whole request, so `t('Not found', 'Nicht gefunden')` works at any depth without passing the request along. Outside a
 * request (command line, WebSocket) `t` uses the default of the installation. Texts in constants at module level would
 * freeze the default: write those as functions.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import type { NextFunction, Request, Response } from 'express'

export type Language = 'en' | 'de'

const isLanguage = (value: unknown): value is Language => value === 'en' || value === 'de'

const current = new AsyncLocalStorage<Language>()

const installationLanguage = (): Language =>
	isLanguage(process.env.BOARD_LANGUAGE) ? process.env.BOARD_LANGUAGE : 'en'

export function languageFromCookie(cookie: string | undefined): Language {
	const own = /(?:^|;\s*)board-language=([a-z]+)/.exec(cookie ?? '')?.[1]
	return isLanguage(own) ? own : installationLanguage()
}

export function languageMiddleware(req: Request, _res: Response, next: NextFunction): void {
	current.run(languageFromCookie(req.headers.cookie), () => next())
}

/** Language of the running request, outside a request the default of the installation. */
export const currentLanguage = (): Language => current.getStore() ?? installationLanguage()

/** The text in the language of the reader. */
export const t = (en: string, de: string): string => (currentLanguage() === 'de' ? de : en)
