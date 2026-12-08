# Observability: Request-ID & Structured Logging

Every HTTP request to our Express servers gets a **request ID**, which is
written to the log and returned on the response as `X-Request-ID`.
This makes it possible to follow a single request across all log lines, WebSocket
connections and external error reports.

## Header

| Header         | Direction          | Behaviour                                                            |
| -------------- | ------------------ | -------------------------------------------------------------------- |
| `X-Request-ID` | Request (optional) | Adopted if it is plausible (8 to 128 characters, `[A-Za-z0-9._~-]`). |
| `X-Request-ID` | Response (always)  | Echoed or freshly generated (UUIDv4 via `crypto.randomUUID()`).      |

The setup is deliberately lightweight, no OpenTelemetry stack. The
"distributed tracing" requirement is met by request ID propagation and structured
logs.

## Available in code

After the `requestIdMiddleware` (in `server/request-id.ts`), two values hang on the
`req` object:

```ts
req.requestId // string, immer gesetzt
req.log // pino.Logger, child mit { requestId }
```

Route handlers should use `req.log` instead of the global `logger`, so that
every log line can be correlated with the request automatically:

```ts
app.get('/foo', (req, res) => {
	req.log!.info({ foo: 'bar' }, 'handling foo')
	res.json({ ok: true })
})
```

If a handler does not want to access `req.log` in a type-safe way, the
fallback `(req.log ?? logger)` works as well.

## No tokens or e-mail addresses in logs

The request log in `server/request-id.ts` writes the path without query string. `/auth/users/:email` and `/auth/gruppe/:token` are logged as these patterns, and any other path segment containing `@` or `%40` is logged as `:email`. Successful `/auth/check` calls (nginx `auth_request` for `/board-content/`) are not logged. The origin rejection log (`server/origin.ts`) uses the same masking.

nginx uses its own `log_format` (`board_ohne_query`) with the same masking plus `/g/:token`, without referer, `error_log … crit` for `/auth/` and `/g/`, and `log_not_found off` (a missing file writes no error line; error lines carry the Referer). Caddy's default log replaces `request>uri` with „(entfernt)“ and drops `request>headers>Referer` (Caddy redacts Cookie and Authorization headers itself). The group link page `/g/…` (nginx) and every answer of `/auth/invite` (sync server) send `Referrer-Policy: no-referrer`, so the browser does not name the address with the token in follow-up requests. What remains in nginx error lines: other errors (for example an unreachable sync server) still print the Referer a client sent; a current browser sends none from these two pages. Docker logs are limited to 5 × 10 MB per container (`x-logging` in `docker-compose.yml`, all three services). Deleting older logs that may still contain tokens: `docs/runbooks/incident-response.md`.

## WebSocket

On the upgrade to `/board-ws`, `server/board/server.ts` takes the request ID from the
upgrade header and creates a child logger `{ requestId, channel: 'board' }`. All log lines
of a WS connection therefore belong to the same trace as the original HTTP
handshake.

## Debugging

```bash
# Alle Log-Lines zu einem Request suchen (auf dem Server):
docker compose logs sync | grep <request-id>

# Frontend-seitig mitsenden (optional), um die eigene Session zu markieren:
fetch('/auth/status', { headers: { 'X-Request-ID': `session-${Date.now()}` } })
```

The sanitizer regex (`^[A-Za-z0-9._~-]{8,128}$`) prevents attackers
from injecting log lines through manipulated headers or filling RAM with oversized IDs.

## Affected files

- `server/request-id.ts`: middleware, sanitizer, ID generator.
- `server/sync.ts`: middleware mounted; WebSocket handshake propagates the ID.
- `server/logger.ts`: pino setup (unchanged, the request ID comes in via the child logger).
- `tests/integration/request-id.test.ts`: end-to-end tests for propagation + sanitizer.
