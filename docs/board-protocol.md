# Board protocol (route `/`, alias `/neu`)

Describes the protocol as built (engine since 2026-10-14; note pad 2026-10-15, course boards 2026-11-19, files and quiz 2026-11-21, live since 2026-11-22). Describes what runs between the browser and the sync server. Background and decisions: `docs/superpowers/specs/2026-10-14-eigenes-whiteboard-design.md`. Code: `server/board/` (server), `src/board/sync/` (client).

## Connection

- WebSocket path `/board-ws` on the sync server (`server/sync.ts`, Hocuspocus in the same process). In production nginx forwards `location /board-ws`, in the dev server the Vite proxy does.
- One WebSocket connection per tab, carrying two documents (Hocuspocus multiplexing).
- Token: a WebSocket token that the client fetches from `GET /auth/ws-token` before every connection attempt and every reconnect, per document (`fetchWsToken` in `src/auth.ts`; the `session` cookie is HttpOnly and is sent automatically), sent in the Hocuspocus auth message. It is valid for two minutes, bound to the account and its `sessionVersion`, and invalid on HTTP routes. The board authentication also accepts a session token (tabs that were open before this change, tools without a browser). If `/auth/ws-token` answers 401, the client sends an empty token (`invalid-token`, final); other errors while fetching count as temporary. A token in the URL is ignored; the server does not pass the cookie and Authorization headers of the upgrade on to Hocuspocus.
- Origin: an upgrade with an `Origin` header that does not match the own origin (scheme and `Host` header, or `https://<BOARD_DOMAIN>` or `BASE_URL`, `server/origin.ts`) gets 403. Without `Origin` (Node clients) it passes.
- Reconnect with backoff is handled by `HocuspocusProviderWebsocket`. After a close with the reason `Reset Connection` (renewed group link, deleted board) the client signs in again at once.
- The server pings every connection every 10 s; the browser answers without JavaScript. A connection without a sign of life for 30 s is dropped (`server/board/server.ts`).
- Texts that the server sends to people (error messages, invite pages) follow the cookie `board-language` of the request, else `BOARD_LANGUAGE`, else English (`server/language.ts`).

## Document names

A board is (room, module). Each board has two documents; the course with `rootFolder` in the course index keeps the names from before the modules (a fresh installation has none), every other course has a three-part name:

| Name (`rootFolder` course) | Name (other module)             | Content                                                       |
| -------------------------- | ------------------------------- | ------------------------------------------------------------- |
| `<courseId>/kurs`          | `<courseId>/<modul>/kurs`       | Course state: hidden slides, timer, following, generation     |
| `<courseId>/arbeit@<n>`    | `<courseId>/<modul>/arbeit@<n>` | Work content (notes, text, drawings, …) of generation `n ≥ 0` |

- `courseId` is the room, `^[A-Za-z0-9_-]+$` (it becomes the folder name). `n` has no leading zeros.
- **Reserved rooms** (`server/board/module.ts`): `vorlage` (the template, one board per module, shared by all trainers) and every room with the prefix `k-` (course board, `k-<datum>-<modul>-<6 Hex>`, e.g. `k-2026-11-23-demo-3fa91c`). No user gets such a room as `courseId` (server, CLI and API reject it, regardless of case). A `k-` room without an entry in `kurs-boards.json` does not exist: `foreign-room`. A course board has exactly one module; the server rejects any other module in the document name with `foreign-module`, staff included.
- `modul` is a course of the course index (see „Course index“ below). `<courseId>/<root-folder course>/…` is not a name (one name per document), and without a `rootFolder` course every two-part name is invalid; the server rejects an unknown module with `invalid-document`. No module may be named like a subfolder of the room (`assets`, `backups`, `quarantine`, `snapshots`); `server/board/courses.ts` checks this when the index is loaded (an index with such a name is invalid). Client: `boardDocPrefix` in `src/board/sync/connection.ts`, which learns the `rootFolder` course from `/auth/status`.

### Course index

The courses are data: `server/board-content/courses.json`, written by the content import (`scripts/board-content/course-index.ts`) and identical to `public/board-content/courses.json` (preview without a server). `{ "version": 1, "courses": [ { "id", "name", "order", "guide": "none"|"staff"|"public", "rootFolder"?: true, "default"?: true } ] }`. `rootFolder`: the boards of that course are stored directly in the room folder with two-part names (live data of older rooms); at most one course has it, none in a fresh installation. `default`: the course of a user without `modul`, of the print view and of the reset route without `?modul=`; without a flag the first course by `order`. The server reads the file once at start (`initCourses`). `GET /auth/status` returns `rootFolder` and `defaultModul` to everyone who is signed in (the client needs them for document names and defaults) and `boards` (all courses with names) to staff.

What iterates courses covers the index **and** every course folder found in a room on disk (`persistence.listBoards`, `snapshot`, `boardModules`): snapshots, listing, archive cleanup and the scan for asset references. A course missing from such an iteration would mean its documents stop counting as references, and the hourly cleanup would delete the uploaded files of those boards 24 hours later. Therefore:

- A room with a board folder the index does not explain (a course folder not in the index, a folder named like the `rootFolder` course, or documents in the room folder while no course has `rootFolder`) is skipped by the cleanup as a whole: no asset, upload or archive in that room is deleted. One error per run and room is logged: `Board-Aufräumen übersprungen: Raum hat Board-Ordner ohne Eintrag im Kursindex …` with `courseId` and `folders` (`.` stands for documents in the room folder). `generations.referencedAssets` refuses (throws) for such a room, so a reset keeps its assets too, and `resetAll` leaves boards of unknown courses alone. Snapshots still cover the unknown folder.
- If the index file is missing or invalid at start, the server logs an error (`Course index unusable …`), starts with an empty registry (`ok: false`). With an empty registry no document name parses, so no board can be opened (template, room boards, course boards, guests included) until the index is restored, `POST /board/kurs-boards` answers `503`, and every cleanup run skips every room and logs one error; nothing is deleted. `GET /` reports the number of courses in the header `X-Courses` (0 here), and the deploy fails its health check on it. Snapshots keep running (they read the disk, not the index). Fix the file and restart.
- The server rejects `<courseId>/arbeit` without `@<n>` with `invalid-document`: for generation 0, Hocuspocus would otherwise hold two documents in memory that write to the same file (`arbeit.bin`).
- A client opens the work document only once the course document has been synced, because only then does it know `n`.

### Course document

| Y.Map        | Key                        | Value                                                                     | written by         |
| ------------ | -------------------------- | ------------------------------------------------------------------------- | ------------------ |
| `hidden`     | frame ID                   | `true` (hidden)                                                           | trainer/freelancer |
| `session`    | `timer`                    | `{ durationMs, running, endsAt, remainingMs, alarmAt }` as a single value | trainer/freelancer |
| `session`    | `followUserId`             | `userId` of the trainer everyone should follow                            | trainer/freelancer |
| `session`    | `arbeitGeneration`         | current generation `n` of the work document (if missing: see below)       | server only        |
| `quiz`       | `frame:<id>#<nr>`          | control of a quiz as a single JSON value (see "Quiz")                     | trainer/freelancer |
| `quizStand`  | same key                   | totals of a quiz as a single JSON value (see "Quiz")                      | server only        |
| `slideTexts` | `<frame id>#<block index>` | text override of one text block of a slide (see "Slide texts")            | trainer/freelancer |

Timer: `endsAt` and `alarmAt` are Unix milliseconds in server time. Each client measures its clock offset with `GET /board/time` (no login, returns only the time; half the round trip counts as travel time, `src/board/sync/server-clock.ts`) and computes remaining time, expiry and alarm freshness with the corrected clock. Without a successful measurement it uses its own clock. The server ends the timer when it runs out (`server/board/timer.ts`): it writes `running: false`, `remainingMs: 0` and sets `alarmAt`, so it rings for everyone also when no trainer is connected.

If a staff client changes `arbeitGeneration`, the server immediately restores the previous value (`guardGenerationField` in `server/board/generations.ts`); the same applies to `quizStand` (`guardQuizStand`, see "Quiz").

If `arbeitGeneration` is missing (room without a reset, or `kurs.bin` was unreadable and is in quarantine), the server takes the smallest generation that matches the files: the highest existing `arbeit@<n>.bin`, or one more than the highest archived in `backups/`, and writes it back to the course document. This way no generation that was already used comes back to life. Without such files, 0 applies.

### Work document

Y.Map `shapes`: shape ID → Y.Map with `type`, `pageId`, `parentId`, `x`, `y`, `index` and the nested Y.Maps `props` and `meta` (data model: see the spec and `src/board/core/types.ts`). Images, PDFs, videos and files refer to assets by URL (`/board/assets/<courseId>/<datei>`).

Types: `note`, `note-pad`, `text`, `draw`, `geo`, `arrow`, `image`, `pdf-viewer`, `embed`, `file`, `video`.

**Files (`file`, `video`, since 2026-11-21):** props `w`, `h`, `src` (own asset, never a foreign URL), `name` (sanitized display name, at most 120 characters, the client truncates it when reading), `bytes` (size in the storage). `file` is the file card for text and code (with a preview that the client fetches, none of it in the document) and for Office; `video` is the player. `image` and `pdf-viewer` now also carry optional `name` and `bytes`. Older documents without these fields stay valid. The kind of a file is given by the extension of `src` (table `server/board/datei-arten.ts`). The server does not check the content of these shapes; clients hide anything broken when reading.

**Note pad (`note-pad`, since 2026-10-15):** props like `note` (`w`, `h`, `color`, `size`, `scale`, `richText`); `richText` is the template. Tearing off a note is not a message of its own: the client creates an ordinary `note` (props and template copied, `meta` = author), the pad itself does not change. The server checks note pads on every change (`guardNotePads` in `server/board/limits.ts`, work document only): `w`, `h` finite and positive, `scale` 0.1 to 40, color and size from the known values, `richText` an object with at most 32 KiB of JSON. If a pad is invalid afterwards (newly created, changed, or another shape renamed to `note-pad`), the server deletes it immediately; all clients receive the deletion, and the log says `Ungültigen Notizblock entfernt` (warn, with ID and reason). The server does not check other shape types (clients hide anything broken when reading).

## Roles and write access

Role, room and module come from `users.json` on every connection (not from the token), for guests from `kurs-boards.json` (see "Course boards"); users without `modul` count as the default course of the course index. The check is in `server/board/auth.ts` (`raumRecht` for the room, `authorizeBoardAccess` for module and document):

| User                    | Rooms                 | Modules                | `kurs` | `arbeit@<n>` |
| ----------------------- | --------------------- | ---------------------- | ------ | ------------ |
| `trainer`, `freelancer` | own                   | any                    | writes | writes       |
| `teilnehmer`            | own                   | own only               | reads  | writes       |
| `trainer`               | `vorlage`             | any                    | writes | writes       |
| `freelancer`            | `vorlage`             | any                    | reads  | reads        |
| `trainer`, `freelancer` | any course board      | only that of the board | writes | writes       |
| guest (group link)      | only its course board | only that of the board | reads  | writes       |

`teilnehmer` and guests have no access to `vorlage` (`foreign-room`). A participant with their own room does not see a course board of another room.

"Reads" means `connectionConfig.readOnly = true`: Hocuspocus discards updates from this connection, and the client sees the scope `readonly`. Participants may edit and delete other people's work content (no hard permissions between participants in v1).

### Rejection

`onAuthenticate` rejects with a reason that the client receives as `reason` in `onAuthenticationFailed`:

| Reason             | Meaning                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-token`    | Token missing, wrongly signed, expired or session ended (`sessionVersion`)                                                            |
| `unknown-user`     | User is not (or no longer) in `users.json`; for guests: link renewed or board removed                                                 |
| `invalid-document` | Document name does not match the schema above                                                                                         |
| `foreign-room`     | Room is not the user's (template: no access for participants and guests; `k-…` without an entry)                                      |
| `foreign-module`   | Participant opens a board of a module other than their own; in a course board, anyone who opens a module other than that of the board |
| `stale-generation` | Work document of a generation other than the current one (after a reset)                                                              |
| `server-error`     | Unexpected error while checking or loading (e.g. file unreadable, I/O)                                                                |

On `stale-generation` the client does not give up: it waits for the new generation in the course document and then reconnects. `server-error` is not a verdict on access: the client tries again later (backoff). `invalid-token`, `unknown-user`, `invalid-document`, `foreign-room` and `foreign-module` are final (status `denied`). The server logs the error itself (`Board-Authentifizierung fehlgeschlagen` or `Board-Dokument konnte nicht geladen werden`, level error).

## Size limits

`server/board/limits.ts` (rationale for the values is there):

| Limit                                              | Value                           | when exceeded                                                                |
| -------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| WebSocket message (`maxPayload`)                   | 8 MiB                           | ws closes the whole connection with code 1009 (even before login)            |
| Message other than SyncStep2 (update, awareness …) | 2 MiB                           | server closes the connection to this document, reason `update-too-large`     |
| Work document (encoded, estimate)                  | 100 MB                          | changes are rejected, reason `document-too-large`; remedy: reset of the room |
| Template of a note pad (`richText`, JSON)          | 32 KiB                          | server deletes the pad (`guardNotePads`, see work document)                  |
| Quiz message (UTF-8)                               | 512 B                           | `quiz-fehler` `ungueltig`, message discarded (see "Quiz")                    |
| Slide text entry (`slideTexts`)                    | 200 strings of 2,000 characters | server removes the entry (`guardSlideTexts`, see "Slide texts")              |
| Slide text entries per board                       | 2,000                           | server removes the entries that exceed the limit                             |

SyncStep2 (on connect: everything the client changed offline) may be up to 8 MiB. The provider receives the reason as `onClose` with `event.reason`; it does not reconnect this document by itself afterwards. An empty SyncStep2 (client already in sync) and readers (`readOnly`) are not affected by the document limit.

## whoami

After every document connection is established, the server sends a stateless message to exactly that connection:

```json
{
	"type": "whoami",
	"userId": "3f2a…16 Hex",
	"name": "Anna Teil",
	"role": "teilnehmer",
	"readOnly": false
}
```

- `userId`: first 16 hex characters of HMAC-SHA256(server secret, email). Anonymous and stable; the email never leaves the server.
- `readOnly` applies to the document over which the message arrived.
- It arrives again after a reconnect.

## Presence

Ephemeral, via the awareness of the work document (the course document has none):

```ts
{
	user: { id: string; name: string } // set by the server
	pageId: string // 'page:<modul>'
	cursor?: { x: number; y: number } // page coordinates
	viewport?: { x: number; y: number; w: number; h: number } // visible area, used for following
	laser?: { points: { x: number; y: number; t: number }[] } // staff only; t in ms of the sender's clock
	editing?: string // id of the shape whose text the client is editing (edit lock)
}
```

- The client sends at most 30 times per second; laser points older than 1 s are dropped. `editing` is sent at once. A client renews its own state also in a background tab, where browsers slow timers down: the interval runs in a worker (`src/board/sync/steady-tick.ts`).
- **Edit lock** (`editing`, `src/board/react/editor/BoardEditor.ts`, `sync/presence.ts`): whoever edits the text of a shape reports its id. The others see "being edited by <Name>" on the shape (`overlays/EditLocks.tsx`) and can neither switch into edit mode nor delete it (`deleteShapes`); selecting, moving and recoloring stay possible. The lock exists only in the client: an older client or a direct write can still delete the shape. The lock ends when the person leaves editing, after 2 minutes without input (`EDIT_LOCK_IDLE_MS`; the next input locks again), when the tab closes, when the connection drops (the server removes the states of the connection), and at the latest after 30 s without renewal (awareness timeout). The server passes the field through unchanged. Without presence (development mode without sync) there is no lock.
- **Safety net:** `richText` stays one value (last writer wins per field). If someone else changes the text of the shape I am editing despite the lock (started at the same time, lock arrived late, or freed after 2 minutes), the shape keeps the foreign version. If I have changed nothing yet in this edit, the edit ends with the notice "<Name> is editing this right now." (selection cleared). Otherwise a copy with my version appears to the right (author me, own undo step), I continue in it and see "<Name> changed the text at the same time. Your version is next to it as a copy." Input not yet written goes only into the copy. The same holds after a lost connection: if two versions of one text meet and Yjs keeps only one, the device whose version was dropped (or, if it is gone, the other one) places the dropped text as a copy next to the shape (`src/board/core/lost-text.ts`).
- **Server override** (`guardAwarenessUpdate` in `server/board/presence.ts`): a connection may only set and remove its own awareness client. The server sets `user` entirely from the connection context (`{ id, name }`); a `user.color` sent by the client is discarded. `laser` stays only for trainer and freelancer; for participants the server removes it. An empty state stays empty.
- Receivers compute the color themselves from the `id` (`colorForUser`) and hide their own other tabs (same `id`). Rounding coordinates to whole board units is up to the client.
- After a reset, presence is attached to the new work document; viewport and name are sent again.

## Assets (files)

| Method | Path                                                 | Who                                     | Result                                                   |
| ------ | ---------------------------------------------------- | --------------------------------------- | -------------------------------------------------------- |
| `POST` | `/board/assets?endung=<ext>[&raum=<id>]`             | everyone with write access              | `201 { url: "/board/assets/<courseId>/<datei>", bytes }` |
| `GET`  | `/board/assets/<courseId>/<datei>[?download=<Name>]` | whoever may read the room (`raumRecht`) | the file                                                 |

- **Kinds and limits** (table `server/board/datei-arten.ts`, shared with the client): image (png, jpg, jpeg, gif, webp) and PDF 20 MB each, video (mp4, webm, mov) 50 MB, text and code (txt, md, csv, json, html, htm, css, js, ts, py, xml, yaml, yml, sql, svg) 5 MB, Office (docx, xlsx, pptx) 20 MB. Everyone who may write to the room may upload all of them (guests and PDFs included; formerly staff only). Other extensions: `415` with `grund: art-nicht-erlaubt`.
- The body is the file itself (`application/octet-stream`), the kind comes from `?endung=` (once, otherwise `400` `endung-ungueltig`). The file name does not go to the server. Legacy path without `endung`: `Content-Type` `image/png|jpeg|gif|webp` or `application/pdf` as before.
- **Content check** (`asset-inhalt.ts`): binary formats by their first bytes (images, PDF; MP4 and MOV `ftyp` from byte 4; WebM EBML; Office ZIP `PK`), text formats must be valid UTF-8 without NUL (BOM allowed). Otherwise `415` `inhalt-passt-nicht`. A CSV from Excel in Windows-1252 fails here; the client advises "CSV UTF-8".
- **Errors** carry `{ error, grund }`: `zu-gross` (`413`, with `grenzeBytes`, checked before reading from `Content-Length` and while streaming), `raum-voll` (`413`), `art-nicht-erlaubt`, `typ-ungueltig`, `inhalt-passt-nicht` (`415`), `endung-ungueltig`, `download-ungueltig`, `raum-ungueltig`, `pfad-ungueltig` (`400`), `leer`, `nicht-angemeldet` (`401`), `keine-berechtigung` (`403`), `fehler` (`500`, saving failed), `zu-viele` (`429` with `Retry-After`), on retrieval `nicht-gefunden` (`404`) and `anfrage-nicht-erfuellbar` (the status that `send` reports, e.g. `416` for a range outside the file or `412` for `If-Match`; without caching).
- Limits: 30 uploads per user and 300 per room (ten times as many, guests get a new identifier per session) in 10 minutes (`429` `zu-viele`), 500 MB of files per room. The server checks the quota before reading: stored files plus the bytes of running uploads (reserved with `Content-Length`, without it with the maximum of the kind) plus the new file; parallel uploads do not exceed it (`413` `raum-voll`). The two rate limits are checked before the quota, after the check of the declared size. Videos up to 50 MB need nginx `client_max_body_size 51m`.
- Without a parameter, the room is the `courseId` of the account. With `?raum=<id>` (client: the open board, if it is a template or course board) it is another room, but only one the account may write to (`raumRecht`, the same check as for sync), otherwise `403`; an invalid room gives `400`. When a course board is created, the server copies the files of the template (see "Copy of the template"), videos included.
- The body is not buffered in memory: the server streams it into a tmp file in the asset folder, hashes it on the way and then renames it.
- Storage `server/data/board/<courseId>/assets/<sha256>.<ext>` (storage extension, `jpeg` → `jpg`), content-addressed: same file, same URL. Uploading an existing file again refreshes its timestamp. Assets belong to the room, not to the board.
- Cleanup (hourly, `server/board/cleanup.ts`): files without a reference (including from `file` and `video` shapes) in the course document or in the work document of the current generation of any board of the room, or in a loaded document of the room, are deleted as soon as they are older than 24 h; leftover upload tmp files likewise. On a reset additionally immediately (see below).
- **Delivery:** fixed Content-Type from the table, never `text/html` or `image/svg+xml`: text and code as `text/plain; charset=utf-8`, Office as `application/octet-stream`, both always as an attachment (`Content-Disposition: attachment`); image, PDF and video without attachment (MOV as `video/mp4`). Every response with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'` (image, PDF viewer and video keep working as subresources), `Cache-Control: private, max-age=31536000, immutable`, `Range` (206, seeking in video). `400`, `401`, `403` and `404` also carry `nosniff` and the CSP. If `send` reports an error (`416` for an unsuitable `Range`, `412` for `If-Match`), the server answers with that status and `Cache-Control: no-store`, without a file type.
- **Download:** `?download=<Name>` delivers the file as an attachment under the sanitized name (no path parts, control and bidi characters removed, at most 120 characters; the extension of the storage is enforced, `setup.bat` on a `.txt` becomes `setup.bat.txt`; header with `filename` and `filename*=UTF-8''…`). Given twice: `400` `download-ungueltig`.

## Storage on the server

```
server/data/board/<courseId>/       Raumordner = Ordner des Automation-Boards
  kurs.bin                      Kurs-Dokument (Yjs-Update)
  arbeit.bin | arbeit@<n>.bin   Arbeitsdokument der aktuellen Generation (Generation 0 heißt arbeit.bin)
  snapshots/<doc>-<ISO>.bin.gz  stündlich bei Änderung (gzip); ab 24 h Alter nur der letzte je (UTC-)Tag, ab 7 Tagen weg
  quarantine/<doc>-<ISO>.bin    nicht lesbare Dateien (Dokument startete leer)
  backups/<doc>-<ISO>.bin       beim Reset archivierte Generationen, 90 Tage (cleanup.ts)
  assets/<sha256>.<ext>         hochgeladene Dateien aller Boards des Raums (ohne Verweis: nach 24 h gelöscht)
  quiz.json                     Durchläufe der Quizze dieses Boards, mit Namen und Antworten (nur bei Quizzen mit Durchlauf)
  quiz.json.kaputt-<ISO>        nicht lesbare quiz.json, beiseitegelegt
  <modul>/                      Ordner des Boards eines anderen Moduls, z. B. <modul>/
    kurs.bin, arbeit@<n>.bin, snapshots/, quarantine/, backups/, quiz.json   wie oben, ohne assets/
server/data/board/vorlage/          die Vorlage: wie ein Raumordner, je Modul ein Board
server/data/board/k-<datum>-<modul>-<hex>/   ein Kurs-Board: wie ein Raumordner (Dokumente im Raumordner, wenn das Modul den `rootFolder` des Kursindex hat, sonst in <modul>/)
server/data/kurs-boards.json        Metadaten und Gruppenlink aller Kurs-Boards (neben users.json, AUTH_DATA_DIR)
server/data/inhalte/<stand>/        eingefrorene Folienstände (neben users.json, AUTH_DATA_DIR)
server/data/api-keys.json           API keys for machines, only as SHA-256 hashes (neben users.json, AUTH_DATA_DIR)
```

`kurs-boards.json` (`{ version: 1, boards: { <id>: … } }`) is written atomically by the server (tmp file + rename) and kept in memory; it never overwrites an unreadable file (reading throws until someone repairs it). Edit by hand only while the sync container is stopped. Storage and operation: `docs/runbooks/course-boards.md`.

`api-keys.json` (`{ version: 1, keys: { <id>: { id, name, user, scopes, sha256, createdAt, lastUsedAt, expiresAt } }, revoked?: [<id>] }`) is written the same way, but the server re-reads it when its inode, mtime or size changed, because the command line tool (`npm run auth:key`) is a second process on the same file. The board WebSocket never accepts an API key (`authorizeBoardAccess` knows only WebSocket and session tokens). Routes and rules: `CLAUDE.md`, section „Machine API keys“; recovery: `docs/runbooks/auth-recovery.md` §8.

Saving happens 2 s after the last change, at the latest after 30 s, atomically (tmp file + rename), and immediately on shutdown. On a planned stop (`SIGTERM`, `SIGINT`, `SIGHUP`) the server first stops reading from the open connections, saves every document and the quiz runs, and only then ends, which closes the connections. On load, the server applies the file once directly in the document and checks it while doing so (`loadInto` in `server/board/persistence.ts`). Snapshots: one is taken every hour if the document changed (`snapshot` in `server/board/persistence.ts`); every snapshot younger than 24 h is kept, of older ones only the newest per UTC day, and everything older than 7 days is deleted (each document keeps at least its newest snapshot). Snapshots are gzip-compressed (`gunzip -c … > <doc>.bin` to restore, runbook `docs/runbooks/board-reset.md`); older snapshots without `.gz` are uncompressed.

## Reset via generations

Emptying in the same document does not work: a client with an old local state would upload everything again via CRDT. That is why the work content gets a new document on every reset.

Triggers: `POST /board/rooms/<courseId>/reset[?modul=<modul>]` (the default course of the index if omitted), `POST /board/rooms/reset-all` (all boards with documents, every room and every module; both trainer only), "Reset board" in the user administration (the open board). Generations apply per board; a reset leaves the other boards of the room untouched. Sequence per board (`server/board/generations.ts`, resets of one board run one after another):

0. Read `n` (course document in memory or `kurs.bin`) and hold `arbeit@<n>` through a server-owned connection (load it from the file if needed). This keeps the state in memory even if all clients leave the generation, and with it the changes of the last seconds that are not saved yet.
1. Write `n + 1` to `kurs.session.arbeitGeneration` and save the course document immediately (if the room is not loaded, the server loads it for this). If saving fails, the server restores the old value in memory (connected clients switch back), forgets the new generation and aborts the reset. From here on `arbeit@<n>` is no longer saved, and `onAuthenticate` rejects new connections to it with `stale-generation`. Connected clients see the switch and leave `arbeit@<n>` by themselves.
2. Close the remaining connections to `arbeit@<n>`.
3. Archive the state from memory to `backups/`, remove the file of `arbeit@<n>`, release the connection from step 0 (Hocuspocus unloads the document). If the archive fails, the server first saves the state to the file of `arbeit@<n>` (it then stays in place) and unloads afterwards; the reset reports the error, the new generation applies anyway.
4. Remove the asset files of the room that no board of the room refers to any more (course document and current generation of every module, loaded documents; the old generation no longer counts); files uploaded during the reset stay. If the references cannot be determined, everything stays (the hourly cleanup tries again).

Nothing resets the template and course boards: `reset-all` and the cleanup of the archives leave them out, and `POST /board/rooms/<courseId>/reset` for `vorlage` or `k-…` answers `409` ("The template and course boards cannot be reset"). The cleanup of assets without a reference applies there too.

The course state (hidden slides, timer) stays, the quiz does not: the reset empties `quiz` and `quizStand` in the course document and deletes `quiz.json` together with `quiz.json.kaputt-*` of the board (hook `nachReset` in `generations.ts`, `zuruecksetzen` in `server/board/quiz.ts`; if that fails, the reset succeeds anyway and the log shows an error). Response: `{ success, courseId, modul, previousGeneration, generation, archiveFile, closedConnections, removedAssets }`; `archiveFile` is `null` if the old generation was empty, `closedConnections` counts only connections the server still had to close in step 2 (current clients have usually switched by then). `404` if the board has no documents, `400` for an invalid module.

Client (`connectBoard`): it observes `arbeitGeneration`. When it changes, the client creates a fresh `Y.Doc` with its own provider, store and presence, reports this via `subscribeArbeit` and discards the old document together with local changes that were not yet sent. The editor receives the new store via `bindConnection` → `editor.setStore`; selection and undo history start over. If the client was offline during the reset, its old work document is rejected with `stale-generation` on reconnect, and it switches in the same way.

## Course boards

A course board is a board of its own, lasting, for one group (room `k-…`, one module). The design is in `docs/superpowers/specs/2026-11-19-kurs-boards-design.md`; where the code differs, the code wins. Routes: `server/board/kurs-board-routes.ts`, group link in `server/auth-routes.ts`.

| Method   | Path                             | Who                                              | Result                                                                                                                                                                                                                               |
| -------- | -------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/board/kurs-boards`             | trainer, freelancer                              | `{ boards, namensmuster, zeitzone, adresse }`: own first, then date descending, then name; with link, never with the email; the settings of the installation, `adresse` is `BASE_URL` (or empty) and the start of copied group links |
| `POST`   | `/board/kurs-boards`             | trainer, freelancer                              | `{ modul, datum, trainer, gruppe }` → `201 { board, link, hinweise }`                                                                                                                                                                |
| `POST`   | `/board/kurs-boards/<id>/link`   | trainer; freelancer only for boards they created | `{ link }` with a new token                                                                                                                                                                                                          |
| `POST`   | `/board/kurs-boards/<id>/slides` | trainer; freelancer only for boards they created | `200 { board, updated }`, see "Updating the slides"                                                                                                                                                                                  |
| `DELETE` | `/board/kurs-boards/<id>`        | trainer; freelancer only for boards they created | `{ name }` (exact name of the board) → `200 { id, dateienEntfernt, hinweis? }`                                                                                                                                                       |
| `GET`    | `/board/inhalt/<stand>/<pfad>`   | valid session (user or guest)                    | file from the frozen version, `Cache-Control: private, max-age=31536000, immutable`                                                                                                                                                  |
| `GET`    | `/auth/gruppe/<token>`           | without login                                    | `{ board: { name, modul, id? }, angemeldet, staff }`                                                                                                                                                                                 |
| `POST`   | `/auth/gruppe/<token>`           | without login, not for logged-in staff (`409`)   | `{ name }` → cookie with guest session                                                                                                                                                                                               |

Guests and participants get `403` on the routes under `/board/kurs-boards`. Errors come as `{ error }`, for invalid input with `feld` (`modul`, `datum`, `trainer`, `gruppe`) and `400`. `trainer` and `gruppe` are 1 to 40 characters, without control and format characters. `hinweise` lists files that the template uses but does not have (`Datei in der Vorlage fehlt: <datei>`); the board is created anyway. If fetching the slides fails, the server answers `502`; if the copy or the entry fails, `500` (a half-copied room folder is removed).

Deleting (`DELETE /board/kurs-boards/<id>`, body `{ name }`): the name must equal the name of the board exactly, otherwise `400` with `feld: "name"` and nothing happens. A template (`vorlage`) answers `403`, an unknown or already deleted id `404`, a freelancer on a foreign board `403`, participants and guests `403`. The order leaves no half-deleted board reachable: (1) the entry is removed from `kurs-boards.json` and the id is added to the list `geloescht` there (group link, guest sessions and `raumRecht` stop working at once; a deleted id is never handed out again, so old sessions can never match a new board); (2) the room is marked as deleted in memory (`server/board/verworfene-raeume.ts`), all connections of the room (guests and staff) are closed with code 4205, the documents are unloaded without being written back, documents that are still loading are refused (`unknown-user`), and the quiz storage drops its state and waits for writes in flight (`verwerfeRaum` in `server/board/server.ts`, `quiz.verwerfen`). The mark is honoured by every write path: the document store, the snapshot job, and the quiz storage (`quiz.json`, also a flush that was already started when the unload began) all do nothing for a deleted room, so no folder and no `quiz.json` can come back; (3) the room folder `board/<id>/` is removed (documents, snapshots, backups, `assets/`, `quiz.json`); (4) the frozen slide set `inhalte/<stand>/` is removed only if no other board uses the same `stand` and no board that is being created has just frozen it (templates do not use frozen sets); a create that gets a set that is being removed freezes it again. Steps 1 to 3 never wait for a create in progress. If step 3 fails, the board stays unreachable, the server logs the error with the board id and answers `200` with `dateienEntfernt: false` and a `hinweis` for the administrator. One log line `Kurs-Board gelöscht` carries id, module, role and result, never a name, token or email. If the entry itself cannot be written, the answer is `500` and nothing has changed.

The name is built from the inputs with the installation's pattern (`BOARD_NAME_PATTERN`, default `{date} {course} {trainer} Group {group}`, with `Gruppe` when `BOARD_LANGUAGE=de`, `server/board/board-name.ts`); the list `GET /board/kurs-boards` carries the pattern and the time zone setting (`namensmuster`, `zeitzone`) for the form's preview. The group link routes are limited to 120 requests per minute per IP (`429`, `Retry-After`); the IP comes from `X-Real-IP`.

### Guest and link version

Joining (`POST /auth/gruppe/<token>`) sets a session cookie like the invite link (30 days, `HttpOnly`, `SameSite=Lax`), but without an entry in `users.json`. Like every session it slides: `GET /auth/status` renews it into a fresh 30-day token for the same board and link version when fewer than 15 days are left, so a guest who comes back within their session keeps it; a renewed link or a deleted board still ends it at once, and nothing renews a session that is no longer valid. The token is HMAC-signed like any other; its email has the form `gast/<raum>/<linkVersion>/<16 Hex>`, the role is `teilnehmer`, the name is the chosen one. The server takes room and version from the signed part and looks them up in `kurs-boards.json` (`kontoAusSitzung`): the account is valid only as long as `link.version` is the one of the session; module and room come from the board. Email addresses of the form `gast/…` are forbidden in `users.json`. The guest form never leaves the server: `/auth/status` returns for guests `user: { name, role, courseId, modul, gast: true, kursBoard: { id, name, stand } }` without email, `/auth/me` returns `{ name, role, modul, gast: true }`; `kursBoard` is also present for an invited participant whose room is a course board; for staff, `boards` stays as before. Joining checks that the request comes from the site itself (in addition to the origin check that applies to every state-changing request, `server/origin.ts`): `Sec-Fetch-Site` must be `same-origin`; if the header is missing (older browsers, pages over http without TLS), `Origin` must match the host in the hostname; without both (curl) it passes.

The board connects via the document name of the course board (`k-…/kurs`, `k-…/<modul>/kurs` and so on). The context of the connection carries `gast: true`; awareness, `whoami` and permissions are the same as for a participant.

**Renewing the link** (`POST /board/kurs-boards/<id>/link`): new token, `link.version` + 1, `link.erneuertAm`. The old link is no longer valid (`404` on `/auth/gruppe/<altes token>`), all previous guest sessions lose their account (`401` on all routes, `authenticated: false` in `/auth/status`). The server also closes all open guest connections of this room across all documents (`schliesseGastVerbindungen`, code 4205 `Reset Connection`); they reconnect and are rejected with `unknown-user`. Connections of staff stay. The token is stored in plain text in `kurs-boards.json` so that "Copy link" still works later.

`kurs-boards.json` has one optional key besides `boards`: `geloescht` (array of ids of deleted boards, see "Deleting"). Files written before the feature have no such key and load unchanged. An older server version keeps the key when it rewrites the file (it writes the parsed content back), but it does not know it, so it would not refuse a deleted id; after a rollback, ids of deleted boards are only protected by their randomness.

### Frozen slide set

A course board shows the slides from the time of creation until staff bring the current ones to it (see "Updating the slides"). `friereInhalteEin(modul)` (`server/board/inhalte.ts`) fetches `/board-content/<modul>/manifest.json` (over `INHALT_BASE_URL`, in production nginx's internal port 8080, because `/board-content/` needs a session on port 80), builds the version `<modul>@<12 Hex SHA-256 des Manifests>` from it (`stand` of the board) and copies all files that the manifest and the slide HTML refer to into `inhalte/<stand>/`. The references `/board-content/<modul>/` are replaced by `/board/inhalt/<stand>/`. The folder is first built completely in a temporary neighbor folder and then renamed; if a file is missing or a path is not allowed, nothing is created. If the folder already exists (same manifest), nothing happens: several boards share a version.

What is copied: manifest, slide HTML, everything both refer to under `/board-content/<modul>/` (images, preview images, copy texts, files to download under `docs/` byte for byte, interactive pages, subtitles, posters, and the videos on slides (`slideVideos`) when the source has them). In the slide HTML every string `/board-content/<modul>/<path>` counts as a reference, also in visible text; a slide that names such a file in its text makes creating course boards fail with 502 if the file does not exist. Module fonts (manifest `schriften`, under `/fonts-ofl/` and the like) are not copied, they stay where they are.

What is not copied and points to the current version under `/board-content/<modul>/`: the MP4 of the explainer videos (`videos[].video`) and the large files of the interactive areas (`interaktiv[].dateien`), because they are not in Git, are often missing and would bloat every version by many MB. The trainer guide of the staff route (`/board/leitfaden/<modul>`) is not part of the version and stays the current one; a public guide (`leitfaden.url`) is a file of the pack and is copied like the others.

It is delivered only with a valid session, of a user or of a guest of a course board (`authMiddleware` in `server/sync.ts`, like `/board-content/` behind nginx `auth_request`), as `Cache-Control: private` and unchangeable (`immutable`). The server checks the version pattern, rejects `..`, backslash and NUL, and resolves symlinks (`404`).

Source of the files on creation: `INHALT_BASE_URL` (HTTP), otherwise the directory `public/board-content/` in the repo if it exists (dev, tests), otherwise HTTP on `http://web:8080`. The sync image has no `public/`, so there the web container applies: its internal port 8080 serves `/board-content/` without a session (`docker-compose.yml` sets `INHALT_BASE_URL=http://web:8080`), its port 80 only with one.

### Updating the slides

`POST /board/kurs-boards/<id>/slides` (button "Update slides" in the panel "Course boards"; `npm start` calls it for every board after a new import) freezes the current slides of the course like on creation. If the version is the one the board has, the answer is `updated: false`. Otherwise the board gets the new `stand`, and group link, notes, drawings and quiz results stay (`server/board/slide-update.ts`):

- Every top-level shape moves by as much as the slide it is nearest to moved. Shapes at a slide that no longer exists move below the board, one place per removed slide.
- Every connection to the course document gets the stateless message `{ "type": "slides", "stand": "<stand>" }`, on connect and after an update. A client that shows another version reloads and returns to its slide, but not while the person types or has unsent changes (`src/board/react/new-slides.ts`).
- The old version folder is removed ten minutes later if no board uses it, so open pages can still load from it.

### Uploaded courses and versions

A course can also reach the server through the API (`docs/api.openapi.json`, `/api/v1/courses`, scope `content:write`) instead of the build. The files in the data directory:

- `courses.json`: `{ version: 1, courses: [{ id, name, order, guide, current, versions: [{ stand, at, by, draftRevision, guide? }], archived }] }`, kept in memory, written atomically (`server/board/course-store.ts`). Without the file the server behaves as before. A file that exists but cannot be read or validated (also a version id of another form or of another course) makes the store **broken**: the error is logged at start, the uploaded courses are not listed, every writing route answers `503` with the rule `registry-broken` and a message that names the file, and nothing is written, so the next write cannot replace the file with an empty list. Reads work. Nothing is deleted because of it (a room folder that no course explains is skipped by the cleanup, see „Course index“).
- `drafts/<id>/`: one draft per course in the layout of a built course, plus `.state/draft.json` (`revision`, `updatedAt`, per file `sha256` of the stored bytes, `received` = sha256 of the bytes as they arrived, `bytes`) and `.state/tmp/` (uploads in progress, emptied when the server starts). Every file is checked on arrival in a worker thread (5 s per file; rule `check-timeout` when exceeded, at most two checks at a time, 429 when the queue is full); a rejected file changes nothing. A slide is stored as the serialisation of the tree that was checked.
- `inhalte/<course>@<12 hex>/`: a published version, in the layout of a frozen slide set (built by `buildVersion`, `server/board/course-version.ts`). A version holds exactly the checked files of the draft that are `manifest.json`, the public guide or below a pack folder, so never `leitfaden.json`, the import report or the draft state, whatever a title or a slide says. A reference from the manifest's address fields or from a slide to a file that the version would not hold fails the publish with the rule `reference-not-in-version`. Files whose bytes stay as they are are hard-linked from the draft (a streamed copy when linking fails), so a publish costs no disk and no memory for them; the manifest, the slides and the public guide are rewritten (addresses `/board-content/<id>/` become `/board/inhalt/<stand>/`) one at a time. This is safe because a draft file is never written in place: every write is a temporary file renamed over the target (`installDraftFile`). The folder ends with the marker `.version.json` (`course`, `stand`, `publishedAt`, and the files with their hashes; not served): a folder with the marker is never deleted by the cleanup whatever the registry says, and a publish never adopts a folder of that name that has no matching marker (`version-build-failed`). The 12 hex characters are the SHA-256 over the manifest bytes and the sorted lines `path sha256` of every file in the draft, so a changed slide gives a new version.
- `guides/<stand>.json`: the staff trainer guide of a version. It is not part of the version, because versions are readable by every session. `GET /board/leitfaden/<course>` reads the guide of the current version there, without a cache; an uploaded current version without a guide file answers 404 (the built-in guide does not apply to it).

**Limits.** One publish runs at a time on a server, up to 8 more wait, the next is answered `429` (`publish-queue-full`, `Retry-After`). At most 200 versions per course (`versions-limit`, `409`) and 100 uploaded courses per installation (`courses-limit`, `409`). `order` of an uploaded course is an integer from 0 to 9999. At most 4 uploads of one key run at the same time (`too-many-uploads`, `429`); the 500 MB window of a key is counted while a file streams in. A check worker may use 256 MB of heap (`check-resources`, `422`). `DELETE /api/v1/courses/<id>/versions/<stand>` (scope `content:write`) removes a version that is not current and that no course board records (`409` with `version-current` or `version-in-use`), its folder and its staff guide; `deletable` in the course list says whether it would. With `BOARD_UPLOADS=off` every writing route answers `403` except `PUT …/current`, so a bad version can still be taken back. At start the server removes leftover temporary files (`inhalte/.tmp-*`, `guides/*.tmp`, `courses.json.*.tmp`, `drafts/*/.state/tmp/*`, `drafts/*/.state/draft.json.*.tmp`).

**The default course.** It is the built-in course flagged `default`, else the first built-in course by `order`. An uploaded course becomes the default only when the installation has no built-in course at all (the first one by `order`, then id, that is not archived and has a current version). An archived course, or an uploaded one without a current version, is never offered for new course boards.

**What `/board/inhalt/` sends.** Every response (errors too) carries `Content-Security-Policy: sandbox; default-src 'none'`, `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: same-origin`, so opening an uploaded file directly in a tab runs nothing in the board's origin. Files with the extensions `.html`, `.htm`, `.js`, `.mjs`, `.css`, `.txt`, `.md` and `.csv` are served as `text/plain; charset=utf-8`, JSON as `application/json`. The board only fetches these files (slide fragments, interactive pages into `srcdoc`, large files as ArrayBuffer, quiz JSON, guides, copy texts) and links to them with `download`; nothing navigates to them. nginx sends the same three headers for `/board-content/`, and serves `.html`, `.htm`, `.js` and `.mjs` there as `text/plain`; the Vite dev server does the same (`server/board/inhalt-types.ts` is the list).

**`current`** (`PUT /api/v1/courses/<id>/current`, or `activate` when publishing) decides which manifest a client loads: `/auth/status` carries `manifestUrl` per course (`user.boards[].manifestUrl` for staff, `user.manifestUrl` for the user's own course): `/board-content/<id>/manifest.json` for a built-in course without a current uploaded version, `/board/inhalt/<stand>/manifest.json` otherwise. The template and room boards therefore show the current version after a reload. A **new** course board records the current version as its `stand` without copying anything; existing course boards keep their `stand` until their slides are updated. A version that is listed in `courses.json` is never removed, also not when the last course board that used it is deleted. Setting `current` to `null` goes back to the built-in files. For a course id that exists in both places the uploaded course keeps the built-in name, order, `rootFolder` and `default`; an uploaded course never has them.

Frame ids must stay the same across versions, because notes, hidden slides, quiz runs and text edits refer to them. Publish returns `removedFrames` (ids and titles that the current version has and the draft has not) and does not refuse.

### Copy of the template

On creation, `kopiereVorlage` (`server/board/kopie.ts`) copies the template of the module into the new room (files only; the server loads the board on the first connect like any other):

- **Taken over:** the work document of the current generation of `vorlage/<modul>` including its history as generation 0 of the new board (if Hocuspocus has it open, its state counts, unsaved changes too, otherwise the file); the references `/board/assets/vorlage/<datei>` then point to `/board/assets/<neuer Raum>/<datei>`, the files are in `<neuer Raum>/assets/`; from the course document `hidden` (hidden slides) and the valid entries of `slideTexts` (edited slide texts, see "Slide texts"; later edits of the template do not follow, edits on the course board stay there).
- **Not taken over:** timer, following (`followUserId`), `arbeitGeneration` (the new board starts at 0), presence, snapshots, archives and files that were only in the template and are no longer linked.
- If a linked file is missing in the template, the reference stays rewritten and the name appears in the `hinweise` of the response. If the template does not exist yet, an empty board is created. If the target room already has data, the copy aborts.
- Writing goes to `.kopie-<zufall>/` next to the room folders and is renamed at the end; if something fails, nothing is left behind. The template is only read.

## Slide texts

Staff can edit the text of a slide on the board ("Edit slide text" at the top right). The slide files are not changed: an edit is an override on top of the imported slide, stored in the Y.Map `slideTexts` of the course document and shown to everyone. Source: `server/board/slide-text.ts` (format, limits), `src/board/sync/slide-texts.ts` (client), `src/board/react/text-edit/` (rule, applying, editing).

| Part  | Value                                                                                                                                                                                                                                                                                                                                               |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| key   | `<frame id>#<block index>`, for example `frame:demo-tour-03-check-in#4`; frame part `frame:` plus at most 100 characters of `A-Za-z0-9_-`, index 0 to 9999 without leading zeros                                                                                                                                                                    |
| value | single JSON value `{ original, texte, von, am }`: `original` hash of the original text of the block (lower-case hex, at most 16 characters), `texte` the new content of the block's text nodes in document order (1 to 200 strings of at most 2,000 characters), `von` display name (at most 200 characters), `am` ISO time (at most 40 characters) |

**Text block.** An element of the slide fragment that has only text and inline formatting (`b i em strong span code br s mark q wbr`) as content, has visible text in at most 200 text nodes of at most 2,000 characters, and is not inside another text block (the outermost element wins). Not editable: everything inside a quiz area (`data-quiz`), an interactive area (`data-interaktiv`) or a copy text field (`data-kopiertext`, its text is what the copy button copies and must equal the file), `svg`, `style`, `script`, elements with the `hidden` attribute, and text that sits directly in an element mixed with block elements. The **block index** is the position of the block among the text blocks in document order.

**Applying.** When the HTML of a slide is put into its shadow root, the overrides of the frame are applied: a block whose current hash (`hashTexts` in `blocks.ts`, over the strings of its text nodes) equals `original` gets `texte[i]` as the `data` of its i-th text node (a missing string keeps the original, an extra one is ignored). If the hash differs (the slide was imported again with other text) the override is not applied and is listed as outdated. The stored text reaches the page only as text node data, never as markup (test: `text-edit.test.tsx`, `blocks.test.ts`). The same happens in the print view and for slides of a frozen slide set (the key uses the frame id, not the version). A frame without overrides costs nothing; thumbnails and the small preview images keep the imported text.

**Beta switch.** The edit mode is a beta feature of the client, off by default and stored per browser (`kurs-board-beta` in localStorage). It changes nothing in the protocol: overrides are applied and shown regardless of the setting.

**Who writes.** Whoever may write the course document (see "Roles and write access"): trainers in the template, trainers and freelancers on a course board. Participants and guests receive the overrides read-only. The server validates the map like the other guarded fields: an entry whose key or value is not of the stated form, and entries beyond 2,000 per board (the last changed first), are removed at once (`guardSlideTexts` in `server/board/limits.ts`; also once when the document is loaded). The log line names the board (document name), the number and the reasons, never a text.

**Concurrent edits.** Last writer wins, per block. While one person edits a block, others see the previous text; there is no lock in this version.

**Course boards.** The copy of the template (`kopiereVorlage`) takes over the valid entries of `slideTexts`. Edits made later on the template or on a course board stay where they were made.

## Quiz

A quiz on a slide (area `data-quiz`, manifest `ContentFrame.quiz[]`): staff controls it, participants answer individually, everyone sees the totals. Design and rationale: `docs/superpowers/plans/2026-11-21-quiz.md`; where the code differs, the code wins. Server: `server/board/quiz.ts` (Hocuspocus hooks), `quiz-regeln.ts` (acceptance, rate limit, totals, names), `quiz-ablage.ts` (`quiz.json`), types and readers in `quiz-protokoll.ts` (shared with the client); client: `src/board/sync/quiz.ts` (control in the course document), `quiz-kanal.ts` (messages).

**Key** `frame:<id>#<nr>` (`nr` 1 to 99, `QUIZ_SCHLUESSEL_MUSTER`), e.g. `frame:lokal-quiz-n8n#1`. The server does not know the questions, only the hash, the number of questions and, per question, four answers (0 to 3).

**Control** (`quiz[<schluessel>]`, written by staff with write access to the course document): `{ lauf, hash, anzahl, phase, frage }` with `phase` `bereit`, `frage`, `aufgeloest` or `beendet`, `frage` 0-based. A missing or invalid entry counts as `bereit` without a run. A **run** is the pair (`lauf`, `hash`) (the server also compares `anzahl`); if one of them changes, the server begins a new run without answers. The staff client writes transitions from the freshly read value (`src/board/sync/quiz.ts`): start (new `lauf`, from `bereit` it stays), resolve (only from `frage`), next question (only from `aufgeloest`, not after the last), finish (only after the last), reset (from any state, new `lauf`, `bereit`). `lauf` is 9 random bytes as base64url (12 characters).

**Totals** (`quizStand[<schluessel>]`, written only by the server with the context `{ server: 'board-quiz' }`): `{ lauf, hash, frage, antworten, verteilung }`. `antworten` counts the people who answered the current question; `verteilung` (per answer A to D) is present only in `aufgeloest` and `beendet`, otherwise `null`. If the control is missing, the server deletes the entry. If a client changes `quizStand`, the server immediately restores the previous value (`guardQuizStand`, log warn). Participants cannot write `quiz` (course document is read-only).

### Messages

Stateless messages as JSON text over the connection to the **course document** (client: `kursProvider.sendStateless`); over the work document the server ignores quiz messages. All types begin with `quiz-`; everything else (e.g. `whoami`) continues unchanged.

| Direction              | Message        | Content                                                                                             | When                                                                                                                                                |
| ---------------------- | -------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| client to server       | `quiz-antwort` | `quiz`, `lauf`, `hash`, `frage`, `antwort` (0 to 3), `id` (counted up by the client, 0 to 2^31 − 1) | Participants tap an answer, also to change it                                                                                                       |
| server to sender       | `quiz-ok`      | `quiz`, `lauf`, `frage`, `antwort`, `id`                                                            | Answer accepted (in the server's memory)                                                                                                            |
| server to sender       | `quiz-fehler`  | `grund`, plus `quiz` and `id` as far as readable                                                    | Message rejected (reasons below)                                                                                                                    |
| server to participants | `quiz-meine`   | `quiz`, `lauf`, `antworten` (per question 0 to 3 or `null`)                                         | in `connected` per quiz with a run; to the other connections of the same `userId` after every answer; to all participants after a new run begins    |
| server to staff        | `quiz-staff`   | `quiz`, `lauf`, `hash`, `anzahl`, `personen` (`userId`, `anzeige`, `verbunden`, `antworten`)        | in `connected` to this connection (per quiz with a run); otherwise bundled 250 ms after an answer, a connect or disconnect, a change of the control |

A staff connection is a connection to the course document with the role `trainer` or `freelancer`, a participant connection one with the role `teilnehmer` (guests are participants). **Exception, the try-out in the template:** in the room `vorlage` (any module) staff plays along. There staff connections are also treated like participant connections for `quiz-meine`, for the list of connected people in `personen` and for accepting answers, and they still receive `quiz-staff`. In a try-out (template or local preview) the card shows only the number of answers, without a total, without "Everyone has answered." and without the list of people who have not answered: nobody in the template has to play along. Course boards and ordinary rooms never get this rule; a course board does not inherit a run from the template (the copy takes only `hidden` from the course document, `kopie.ts`, and never `quiz.json`). Participants never receive `quiz-staff`, never other people's answers and never names. `personen` contains everyone with an entry in the run and all currently connected participants without an entry (`antworten` then all `null`), sorted by `anzeige` (`localeCompare` `de`); `verbunden` means: at least one course connection of this `userId` is open. If several `userId` have the same name (after `trim`, ignoring case), the one that appeared first in the run keeps the name, the next gets ` (2)`, then ` (3)`.

### Accepting an answer

Order of the checks (`annehmen` in `server/board/quiz.ts`, `pruefeAntwort` in `quiz-regeln.ts`); the first violation is answered with `quiz-fehler` and the reason:

1. Text at most 512 bytes (UTF-8), valid JSON and valid shape (`leseNachrichtAnServer`), otherwise `ungueltig`. A type without the prefix `quiz-` is silently ignored. Invalid messages also count for the rate limit.
2. The document is a course document and the context is a `BoardContext`, otherwise silently ignored.
3. Rate limit: per `userId` and board at most 20 quiz messages in 10 s (sliding window), otherwise `zu-schnell` (at most one notice per window, the message is discarded). The rate limit applies before the role check.
4. Role `teilnehmer`, or, only in the room `vorlage`, `trainer` or `freelancer`; otherwise `nur-teilnehmende`. The server decides by the room; the client only mirrors it.
5. The storage of the board is loaded (the message waits for it).
6. There is a control for the key in `frage`, otherwise `nicht-offen` (also for `aufgeloest`, `beendet` and `bereit`).
7. `lauf` and `hash` match the control, otherwise `anderer-lauf`.
8. `frage` is the current question, otherwise `andere-frage`.
9. New person and already 300 people in the run: `voll`.
10. Save: create `personen[userId]` (`name` = current name, `seit`, `antworten` filled with `null`), `antworten[frage] = antwort`. The last answer counts. Then `quiz-ok`, `quiz-meine` to the other connections of the same person, recompute `quizStand`, schedule storage and the staff message.

Messages of a board run one after another (one promise chain per board) so that order and counting are right. No error in the quiz ends the process: `nachricht` and all timer callbacks catch everything and, for an answer, reply with `server`.

### Limits

| Limit                     | Value               | when exceeded                                                        |
| ------------------------- | ------------------- | -------------------------------------------------------------------- |
| Quiz message              | 512 bytes           | `ungueltig`                                                          |
| Rate per person and board | 20 messages / 10 s  | `zu-schnell`, discarded                                              |
| Questions per quiz        | 20                  | import aborts; control invalid                                       |
| Answers per question      | exactly 4           | import aborts                                                        |
| Quiz entries per board    | 50                  | further keys ignored, log warn                                       |
| People per run            | 300                 | `voll`                                                               |
| Name in `quiz-staff`      | 1 to 200 characters | the client's reader discards the message                             |
| `quiz.json` on load       | 15 MiB              | treated as unreadable (see storage); derived from the maximums above |

Messages over 2 MiB are closed as before by `beforeHandleMessage` (see size limits).

### Storage

`quiz.json` is in the folder of the board next to the document files (`server/data/board/<raum>/quiz.json`, for other modules `<raum>/<modul>/quiz.json`), in the data volume. Document storage, snapshots, archive, cleanup and backup do not touch it, and `hasDocuments` does not see a board that has only `quiz.json`.

```json
{
	"version": 1,
	"quizze": {
		"frame:lokal-quiz-n8n#1": {
			"lauf": "Xy3kP0aQ9bR_",
			"hash": "0a1b2c3d4e5f",
			"anzahl": 6,
			"begonnen": "2026-11-23T09:12:00.000Z",
			"personen": {
				"3f2a9c01d4e5b6a7": {
					"name": "Anna Teil",
					"seit": 1763889120000,
					"antworten": [2, null, null, null, null, null]
				}
			}
		}
	}
}
```

- Each quiz holds only the current run; a new one replaces the old one, the old answers are gone. The file contains **names and answers**.
- Loaded at the first `afterLoadDocument` of the course document; every quiz action of the board waits for it. Afterwards the server reconciles: per control check the run, remove entries without a control, recompute `quizStand` and write only if it differs.
- Unreadable, invalid or over 15 MiB: rename to `quiz.json.kaputt-<ISO wie bei Snapshots>` (ISO as for snapshots), log error `Quiz-Ablage nicht lesbar, beiseitegelegt; starte leer`, continue empty. Other read errors (e.g. EIO) are thrown: then waiting messages are answered with `server`, and nothing is written over the file.
- Writing 1 s after the last change, at the latest after 5 s, atomically (`writeAtomic`); immediately when the course document is unloaded and on shutdown (`board.quiz.flush()`). An empty storage deletes the file. After a hard crash up to 1 s of answers is missing; the card shows a missing own answer again with "Choose an answer. You can change it until the answer is shown.".
- A board reset deletes `quiz.json` and all `quiz.json.kaputt-*` of the board, and the content of `quiz` and `quizStand`. A copy of the template takes over none of this: the course board starts `bereit`.
- Frozen slide sets take the question file along (`quiz/<slug>-<nr>.json`, URL in the manifest rewritten to `/board/inhalt/<stand>/`).

### Special cases

| Case                                                           | Server                                                                                                 | Client                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Reset (staff)                                                  | new run, empty run, `quizStand` to 0, empty `quiz-meine` to all, `quiz-staff`                          | Card shows `bereit`                                                          |
| Control deleted                                                | run and `quizStand` key gone                                                                           | `bereit`                                                                     |
| Changed questions (hash of the control ≠ hash in own manifest) | a hash change in the same run begins a new run                                                         | Notice "The questions have changed. Reload the page.", answers locked        |
| Server restart                                                 | `quiz.json` on the first load of the course document, reconciliation; control and totals in `kurs.bin` | reconnects, receives `quiz-meine` or `quiz-staff`                            |
| Reconnect                                                      | `connected` sends `quiz-meine` or `quiz-staff`                                                         | an answer without `quiz-ok` counts as not sent after 5 s                     |
| Second tab of the same person                                  | one person (same `userId`), `quiz-meine` to the other tab                                              | both tabs show the same choice                                               |
| New device, renewed group link                                 | new `userId`, so a new person                                                                          | as new                                                                       |
| Person joins during a question                                 | in `quiz-staff` as connected without an answer                                                         | sees the current question and can answer                                     |
| Answer after resolving                                         | `nicht-offen`                                                                                          | "Too late: the answer has already been shown."                               |
| Staff clicks an answer (course board, ordinary room)           | (the client does not send) `nur-teilnehmende`                                                          | Answers not clickable for staff                                              |
| Staff clicks an answer in the template                         | accepted and counted like a participant's answer                                                       | Line "Trial run in the template. Course boards start without these answers." |
| Local preview (`?dev=1`, no sync server)                       | nothing: the card runs one person's quiz in memory (`quiz/lokal.ts`), nothing is stored or synced      | Line "Local preview. Answers stay in this browser tab only."                 |
| Two trainers at the same time                                  | last value wins                                                                                        | Button locked for 300 ms after a click                                       |
| Board reset                                                    | `quiz`, `quizStand`, `quiz.json` gone                                                                  | `bereit`                                                                     |

### Logging

| Level | Message                                                                                                                                                | Fields                                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| info  | `Quiz-Durchlauf begonnen`                                                                                                                              | `documentName`, `quiz`, `lauf`, `anzahl`                                                                     |
| info  | `Quiz beendet`                                                                                                                                         | `documentName`, `quiz`, `lauf`, `personen` (number)                                                          |
| debug | `Quiz-Antwort`                                                                                                                                         | `requestId`, `userId`, `documentName`, `quiz`, `frage`                                                       |
| warn  | `Quiz-Nachricht abgelehnt`                                                                                                                             | `requestId`, `userId`, `documentName`, `grund` (only `ungueltig`, `zu-schnell`, `voll`; the others at debug) |
| warn  | `Client wollte quizStand ändern; zurückgesetzt`, `Zu viele Quiz-Einträge; ignoriert`                                                                   | `documentName`                                                                                               |
| error | `Quiz-Nachricht fehlgeschlagen`, `Quiz-Ablage nicht lesbar, beiseitegelegt; starte leer`, `Quiz-Ablage nicht geladen`, `Quiz-Ablage nicht gespeichert` | `err` or `datei`, `grund`, `documentName`                                                                    |

No names, answers, email addresses or tokens in the log.

## Trainer guide

| Method | Path                       | Who                                             | Result                                                                                                   |
| ------ | -------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET`  | `/board/leitfaden/<modul>` | trainer, freelancer (role live from users.json) | `LeitfadenDatei` (`src/board/content/types.ts`); participants 403, without login 401, unknown module 404 |

- The source is `server/board-content/<modul>/leitfaden.json`, produced by the content import. Where the text comes from depends on the course (`leitfaden` in its configuration): `notizen` (the `leitfaden.md` notes next to each slide, `scripts/board-content/leitfaden-notizen.ts`), `adapter` (a source that an import adapter parses, see `CLAUDE.md`, „Import adapters“) or `keiner` (no guide, the import writes no file). One entry per slide, assigned via the frame ID. The HTML of an entry is sanitized against an allowlist (below); a violation aborts the import. Never under `public/` (except for a public guide, below), never in the client bundle. The server reads the file once and keeps it in memory; response with `Cache-Control: private, no-cache` (ETag).
- Content: `{ version: 2, modul, quelle: { repo, commit, handbuch, importiertAm, dateien }, folien: [{ frameId, folie, gruppe, nr, titel, format, angaben: [{ label, wert?, zusatz?, vorschlag }], html }] }` in course order. `angaben` are the chips of the handbook except format and frame, e.g. `{ label: 'Dauer', wert: '~3 Min.', vorschlag: true }` or `{ label: 'Übung mit Trainerbetreuung', wert: 'ab 14:00', vorschlag: false }`. `html` is sanitized on import: only `h2`–`h6`, `p`, `ul`, `ol[start]`, `li`, `strong`, `em`, `code`, `a[href,target,rel]` with http(s), `span.lf-marke` (the German marks „Vorschlag“ (suggestion), „bitte prüfen“ (please check)) and `span.lf-leise` („→ Folie N“); a violation aborts the import.
- Change detection: `quelle.dateien` holds one SHA-256 per source chapter over the content extracted from it. `import.ts --nur-leitfaden --pruefen` only compares and ends with 1 if a chapter is changed, new or gone; then import again without `--pruefen` and commit. An import adapter that reads an external source defines what a chapter is.
- Client: the panel code is a chunk of its own that only staff load (after whoami); it fetches the data on the first opening of the panel and keeps it until reload. Participants load neither chunk nor data.
- Guide window (`/leitfaden`, chunk of its own): follows the board in the same browser via `BroadcastChannel('kurs-board-leitfaden')`. The board (staff, or every role for a public guide) sends `{ typ: 'folie', frameId, modul, url? }` on every slide or board change (`frameId: null` = overview), the window sends `{ typ: 'frage' }` when it opens, the board answers with the current slide and its module (`modul` matching `^[a-z0-9-]{1,40}$`, otherwise discarded). The window loads the guide of the module from the last board message; only until the first message does the module apply as in the board (`?modul=`, remembered choice, login). This does not reach other devices.
- Public guide (`board.json`: `"leitfadenOeffentlich": true`; manifest `leitfaden: { oeffentlich: true, url }`, type `ContentLeitfaden`): the course declares its guide part of its content. The import writes it as `public/board-content/<modul>/leitfaden-oeffentlich.json` (same `LeitfadenDatei` format and allowlist) and no `server/board-content/<modul>/leitfaden.json`; `GET /board/leitfaden/<modul>` then answers 404. A frozen slide set copies the file and rewrites `leitfaden.url` like every manifest URL (`/board/inhalt/<stand>/leitfaden-oeffentlich.json`, no login), so a course board keeps the guide that matches its slides. The client shows the button and panel to every role when the manifest declares it, loads the file from `url`, and shows non-staff the line "In this course, everyone can see the trainer guide. Usually only trainers and freelancers see it." at the top of the panel. In the channel message `url` is optional and accepted only as `/board-content/<modul>/leitfaden-oeffentlich.json` or `/board/inhalt/<modul>@<12 hex>/leitfaden-oeffentlich.json`; the guide window loads it from there and shows the same line to visitors who are not signed-in staff.

## Print view

Route `/neu/druck/<roomId>/<gruppe>[?modul=<modul>][&stand=<stand>]` (chunk of its own, groups from the manifest of the module, the default course of the index if omitted; `stand=<modul>@<12 Hex>` only for course boards: slides and groups from the frozen slide set):

- Connects with a WebSocket token that it fetches with the session cookie of the logged-in person (as the board does, `fetchWsToken`) and their room right (`raumRecht`, as for the board); room and module are in the document name (`<roomId>/kurs` or `<roomId>/<modul>/kurs`, and `arbeit@<n>` accordingly). `connectBoard({ presence: false })`: awareness stays empty, nobody sees the print view as a person.
- Waits for the sync, then lays out all frames of the group one below the other, one print page per frame: page width = slide width (`folie-mass`, mostly 1200 px), height in the aspect ratio of the frame, one named `@page` rule per size, `break-after: page`. The slide is always HTML (shadow DOM, no levels of detail), above it the work shapes of the frame with the same components as on the board, frame-local and clipped at the frame edge. No controls, also no copy icons in the copy text fields of the slide (`data-kopiertext`).
- Done signal: `[data-testid="druck-status"]` with `data-state="loading" | "ready" | "error"`; `ready` as soon as all slides are visible, all images (also in the shadow roots) and PDF pages are loaded and the fonts are ready. On `error` the reason is in the text.
- Shapes outside all slides get extra pages "Free area" at the end of the group's pages (`print/free-area.ts`).
- Printing is done in the browser (print, save as PDF); an automatic backup as PDF no longer exists.

## Logging

pino child with `channel: "board"`. Lines of a WebSocket connection carry its `requestId` (from `X-Request-ID` of the upgrade or newly generated, see `docs/observability.md`).

| Level | Message                                | Fields                                                    |
| ----- | -------------------------------------- | --------------------------------------------------------- |
| info  | `Board-WebSocket verbunden`/`getrennt` | `requestId`, on disconnect `code` (one line per tab)      |
| info  | `Board verbunden`                      | `requestId`, `userId`, `role`, `documentName`, `readOnly` |
| info  | `Board getrennt`                       | `requestId`, `userId`, `documentName`, `changes`          |
| warn  | `Board-Zugriff abgewiesen`             | `requestId`, `documentName`, `reason`                     |
| warn  | `Board-Nachricht abgelehnt`            | `requestId`, `userId`, `documentName`, `bytes`, `reason`  |
| info  | `Board zurückgesetzt`                  | result of the reset                                       |
| debug | `Board-Änderung`                       | `requestId`, `userId`, `documentName`, `bytes`            |

The quiz logs additionally (section "Quiz", Logging), likewise without names, answers, email addresses and tokens.

Email addresses and tokens appear in none of these lines.
