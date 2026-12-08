/**
 * server/json-body.ts: the JSON body parser of the sync server, except for the raw files of a course draft.
 *
 * `PUT /api/v1/courses/:id/draft/files/*` takes the file as raw bytes and streams them to disk; a `.json` file must not
 * be parsed on the way (the parser would consume the body and the file would be stored empty). Express matches routes
 * case-insensitively, so `/DRAFT/FILES/` reaches the same handler: the exemption matches the same way.
 */

import express, { type RequestHandler } from 'express'

const RAW_FILE_ROUTE = /\/draft\/files\//i

const jsonBody = express.json()

export const jsonBodyExceptDraftFiles: RequestHandler = (req, res, next) =>
	RAW_FILE_ROUTE.test(req.path) ? next() : jsonBody(req, res, next)
