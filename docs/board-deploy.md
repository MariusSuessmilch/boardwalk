# Deploying Boardwalk

Protocol: `docs/board-protocol.md`. This page describes how an installation is deployed and checked, for any server. Placeholders: `<your-domain>` is the public address, `/opt/boardwalk` the checkout on the server (any path works), `<course>` a course id from the course index. Backups and rollback: `docs/runbooks/rollback.md`.

The board is the only interface: route `/`, print view `/neu/druck/<roomId>/<gruppe>`. It runs in Docker Compose with three services: `caddy` (HTTPS, ports 80 and 443), `web` (nginx with the built app, no port to the outside) and `sync` (Node.js: auth, Hocuspocus on `/board-ws`, assets under `/board/`, port 3002 only on `127.0.0.1`). Data lives in the volume `auth-data` under `server/data/` (`board/`, `users.json`, `kurs-boards.json`, `inhalte/`); there is no copy of it outside the server except the backup you make before a deploy (`docs/runbooks/rollback.md`).

## Settings

An installation is configured by environment variables, read by Docker Compose (from the shell, from `.env` next to `docker-compose.yml`) and passed to the services by `docker-compose.yml`.

| Variable             | Default                                   | Read by         | Meaning                                                                                                                                                                                                                                                                                                         |
| -------------------- | ----------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`        | none (set it)                             | `sync`          | Secret for session tokens. At least 32 characters; a shorter one stops the server at start. Without it a secret is generated and stored in `users.json`.                                                                                                                                                        |
| `BOARD_DOMAIN`       | `localhost`                               | `sync`, `caddy` | Public address without scheme. Caddy obtains the certificate for it; the origin check accepts `https://<BOARD_DOMAIN>`. With `localhost` Caddy uses its own certificate.                                                                                                                                        |
| `INVITE_TTL_DAYS`    | 14                                        | `sync`          | Validity of new invite links in days.                                                                                                                                                                                                                                                                           |
| `BOARD_NAME_PATTERN` | `{date} {course} {trainer} Group {group}` | `sync`          | Name of a new course board. Placeholders `{date}` (`YYYY-MM-DD`), `{course}` (course name), `{trainer}`, `{group}`. The server sends it to staff, the form's preview uses it. Existing boards keep their stored names. An invalid value is logged and ignored.                                                  |
| `BOARD_LANGUAGE`     | `en`                                      | `sync`, `web`   | Default language of the interface, `en` or `de`; each person can switch for their browser. It is built into the app, so rebuild `web` after a change. In German the default board name says `Gruppe`. An invalid value is logged and means `en`.                                                                |
| `BOARD_TIMEZONE`     | empty = the browser's time zone           | `sync`          | IANA time zone (`Europe/Berlin`) for "today" in the form for a new course board. An invalid value is logged and ignored.                                                                                                                                                                                        |
| `BOARD_UPLOADS`      | `on`                                      | `sync`          | `off` makes every writing route of the course upload API answer 403 and name this setting. Reading, and versions that are already published, keep working. The settings section "Courses" says so. Anything but `on` or `off` is logged and means `on`.                                                         |
| `INHALT_BASE_URL`    | set by `docker-compose.yml`               | `sync`          | Where the sync server fetches slides when it freezes a course board (nginx's internal port).                                                                                                                                                                                                                    |
| `SYNC_PORT`          | 3002                                      | `sync`          | Port of the sync server (outside Docker).                                                                                                                                                                                                                                                                       |
| `BASE_URL`           | none                                      | CLI, `sync`     | Address for the invite links the CLI prints (`BASE_URL=https://<your-domain> npm run auth:add -- …`) and for group links that staff copy. `docker-compose.yml` sets it to `https://<BOARD_DOMAIN>` unless you give another value; without any value the copied link uses the address the board was opened with. |

Group names of a course (the row labels in the slide list) come from the course itself (`gruppenNamen` in its `board.json`). An installation can supply names for courses that carry none in `public/theme/group-names.json` (`{ "<group>": "<name>" }`, see „Installation theme“ in `CLAUDE.md`).

Settings can also live in a file `docker-compose.override.yml` next to `docker-compose.yml` (Git-ignored): Docker Compose reads it by itself in every command and merges it over the services, for example `services: { sync: { environment: { BOARD_TIMEZONE: Europe/Berlin } } }`. An installation that keeps its files in a content folder puts the file there.

## First installation

1. A server with Docker and Docker Compose, ports 80 and 443 open, a DNS record for `<your-domain>` pointing to it (for a test without DNS leave `BOARD_DOMAIN` unset: the board answers for `localhost`).
2. Check out the repository to `/opt/boardwalk`, create `.env` with `AUTH_SECRET=<random>` and `BOARD_DOMAIN=<your-domain>`.
3. Content: `public/board-content/<course>/` (and `server/board-content/courses.json`, the trainer guides) must be built and present in the checkout; the web container serves it statically. The demo course ships with the repository. See `CLAUDE.md`, „Content model“.
4. `docker compose build && docker compose up -d`.
5. Create the first trainer: `docker compose exec sync npx tsx server/cli.ts seed --email <you> --name <Name>`; the invite link is printed (set `BASE_URL=https://<your-domain>` so it carries the public address).

## Before a deploy

1. **What goes live.** Check which state runs on the server: `ssh <server> 'git -C /opt/boardwalk log --oneline -1'`.
2. **Content.** `public/board-content/<course>/` and the trainer guides under `server/board-content/<course>/` must be in the wanted version.
3. **Server prerequisites.** `.env` exists in the checkout. Fonts are not a build requirement: the engine ships Atkinson Hyperlegible Next. An installation theme (`public/theme/`) may refer to font files that are not in Git; check that they exist under `public/` before you build, or the page falls back to the default font.
4. **Free space.** Look at `df -h` on the host (`docs/runbooks/course-boards.md`).
5. **Invite links.** `/auth/invite` redirects to `/` after login (or `?next=`/`INVITE_REDIRECT`). Create them with `BASE_URL=https://<your-domain>`.

## Deploy

```bash
# local checks, then publish to the branch your installation deploys from
./node_modules/.bin/vitest run && ./node_modules/.bin/tsc --noEmit -p tsconfig.app.json && npm run docs:api:check
./node_modules/.bin/vite build && npm run size
```

On the server: pull, back up the volume data (`docs/runbooks/rollback.md`), `docker compose build`, `docker compose up -d --force-recreate`, then check the start page over https and `http://localhost:3002/` on the host. The sync server answers `GET /` with the header `X-Courses: <n>`; 0 means the course index is missing or invalid (see „Course index“ below). A deploy that automates this should fail on it.

```bash
ssh <server> 'cd /opt/boardwalk && docker compose ps && docker compose logs --tail=50 sync | grep -iE "board"'
```

## Check after the deploy

1. Open `https://<your-domain>/` with a trainer invite: status "connected", all slides of a course, preview images in the overview, sharp HTML when zooming in.
2. Second browser with a participant invite: place a note, it arrives at the trainer; the participant sees no staff switches.
3. Paste an image with Cmd+V (checks `POST /board/assets` behind nginx; the limit is 51 MB, see „Files on the board“ below).
4. Admin panel (trainer): the user list loads (`/auth/users`).
5. `docker compose exec sync ls server/data/board/<courseId>/` shows `kurs.bin` and `arbeit*.bin` after 30 s at the latest.
6. Trainer guide: the button "Trainer guide" at the top right opens the panel with the text of the current slide and switches along when paging; the participant browser has no button, except on a course whose guide is public.
7. nginx: `docker compose exec web nginx -t` reports "syntax is ok"; `/board-content/` is served only with a valid session (`auth_request /_board_auth` calls `GET /auth/check`). `curl -sI https://<your-domain>/board-content/<course>/manifest.json` without a cookie shows `401`. With the cookie of a signed-in person (HttpOnly, copy it from the browser's developer tools: `-H 'Cookie: session=<token>'`) and `-H 'Accept-Encoding: gzip'` it shows `200`, `Content-Encoding: gzip` and `Cache-Control: no-cache`. `curl -sI https://<your-domain>/_board_auth` shows `404` (internal only). Creating a course board still works (it uses port 8080, see below).

## Course index: what to check

The list of courses is `server/board-content/courses.json`, written by the content import (`public/board-content/courses.json` is the same file for the local preview). The sync image contains only `server/`, so the file must be in the image: `COPY server ./server` takes it along; there is nothing to configure. After the deploy:

1. `docker compose logs sync 2>&1 | grep "Course index"`: one line `Course index loaded` with the course ids and the `rootFolder` course. If the file is missing or invalid the log says `Course index unusable (...)`, level error: with an empty registry no document name parses, so **nobody can open any board** (template, room boards, course boards, guests included) and none can be created (`503`) until the index is restored; every hourly cleanup run logs `Board-Aufräumen übersprungen: Kursindex fehlt oder ist ungültig` and deletes nothing. The sync server's `GET /` carries the header `X-Courses: <n>` (number of courses in the registry); a deploy should fail its health check when it is 0. Restore the file (re-deploy) and restart `sync`.
2. After the first hourly cleanup (or `docker compose logs sync | grep "Board-Aufräumen"`): no line `Raum hat Board-Ordner ohne Eintrag im Kursindex`. Such a line names a room and a folder under `server/data/board/<room>/` that no course in the index explains; the cleanup leaves that whole room alone and deletes nothing in it. The safe remedies are to restore the course in the index (then the folder is explained and the room is cleaned normally) or to leave the room skipped. **Do not move or rename the folder to make the warning go away:** a folder that is gone, or has a name that is not a valid course name, no longer counts as a reference, and the next hourly run deletes the uploaded files that only that board refers to. Whoever really wants to remove a board folder must first accept that those files are deleted.
3. The usual snapshot lines still appear and `docker compose exec sync ls server/data/board/<room>/` shows `snapshots/` for every board folder.

Existing rooms keep working unchanged: the course with `rootFolder` (if there is one) stays in the room folder, every other course in `<room>/<course>/`.

## Course boards: what to check

The course boards feature (template, one board per group, group link `/g/<token>`, section "Course boards" in `docs/board-protocol.md`) needs no extra container. What is added, and what has to be right beforehand:

1. **Volume.** `auth-data` (`/app/server/data`) additionally contains `kurs-boards.json` and `inhalte/<course>@<hex>/`; both are created when the first board is set up. It sits next to `users.json` and belongs in every backup (`docker compose cp sync:/app/server/data`). If the volume is restored from an older backup, the entries of newer course boards are missing; their room folders are then considered orphaned (guests can no longer get in).
2. **Sync reaches web.** When a board is created, the sync container fetches the manifest and the files over HTTP: `INHALT_BASE_URL` (in `docker-compose.yml` `http://web:8080`). Since `/board-content/` needs a session on port 80, the sync server uses nginx's internal port 8080 (second `server` block in `nginx.conf`: only `/board-content/`, everything else 404; `web` exposes 80 and 8080 inside the Docker network, no port to the outside; Caddy proxies only to port 80). The sync image has no `public/`. Check: `docker compose exec sync wget -qO- http://web:8080/board-content/<course>/manifest.json | head -c 100`. The web image must contain the courses you want to create as a course board.
3. **nginx.** `location /board/` passes `/board/kurs-boards*` and `/board/inhalt/*`, `location /auth/` passes `/auth/gruppe/*` through to `sync`; both set `X-Real-IP $remote_addr`, on which the rate limit of the group link depends (120 requests per IP and minute; a whole group may sit behind one NAT address). `/g/<token>` is not a file and falls back to `index.html` in `location /`; the page recognises the path itself. Check: `curl -sI https://<your-domain>/g/x | head -1` (200, the start page) and `curl -s https://<your-domain>/auth/gruppe/<32 characters>` (`404 {"error":"Unknown group link"}`, German with `BOARD_LANGUAGE=de`).
4. **Port 3002.** `docker-compose.yml` publishes the sync port only on `127.0.0.1` (`'127.0.0.1:3002:3002'`), so that `X-Real-IP` comes only from nginx and the rate limit takes effect; the server reads the header only from loopback and private network addresses (`docs/runbooks/course-boards.md`). The sync health check of a deploy (`curl http://localhost:3002/` on the host) keeps working. The container health check calls `http://127.0.0.1:3002/` (not `localhost`, which resolves to the IPv6 loopback inside the container while the server listens on IPv4 only). After the deploy, check from outside: `curl -m 5 http://<server-ip>:3002/` must not answer.
5. **Cookie and origin check.** The site runs over https behind Caddy: nginx passes `X-Forwarded-Proto` through and the session cookie carries `Secure`. Joining checks `Sec-Fetch-Site` and, if the header is missing, `Origin` against the host; a join from another site gives `403`.
6. **Template and first board.** As a trainer, open the template of a course (`/?vorlage=<course>`), put something on it, create a course board (☰ → "Course boards …" → "New course board"), open the group link in a private window, enter a name, place a note. Then "Renew link": the private window loses its connection. The board's name follows `BOARD_NAME_PATTERN`.
7. **Videos.** MP4 files of explainer videos are not part of the frozen slide set and not in Git; they stay on the server under `public/board-content/<course>/videos/` in the checkout.

## Rollback

Code rollback as in `docs/runbooks/rollback.md` (revert and publish). The data is restored from the backup you made before the deploy.

## Files on the board: check after the deploy

Everyone with write access can put images, PDFs, videos (up to 50 MB), text, code and Office files on the board (`docs/board-protocol.md`, section „Assets“). Before the deploy, look at `df -h` on the host (space needed: `docs/runbooks/course-boards.md`, „Disk space: files on the board“). Afterwards, check as a trainer in a course board or in the template:

1. **Video of about 45 MB** (MP4 or WebM): drag it onto the board: placeholder with progress, then the video card; a click plays it, seeking works (range). If the upload breaks off midway, raise nginx `proxy_read_timeout` and `proxy_send_timeout` for `/board/` to 300 s.
2. **nginx limit:** a video just over 50 MB is already rejected in the browser ("The limit for videos is 50 MB."); `curl -s -o /dev/null -w '%{http_code}\n' -X POST --data-binary @<file-over-51-MB> -H 'Cookie: session=<token>' 'https://<your-domain>/board/assets?endung=mp4'` must return `413` (not 502), and `docker compose exec web nginx -T | grep client_max_body_size` shows `51m`.
3. **Download with umlauts in the name:** put a CSV named `Übersicht März.csv` on the board, click "Download": the file has exactly that name, content unchanged. The same for an image and for a PDF.
4. **HTML is not executed:** put an `.html` with `<script>` on the board: the card shows the source text; `curl -sI` on the file URL shows `Content-Type: text/plain`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`.
5. **PDF viewer and image work** despite the header (page 1 is rendered).
6. As a guest via a group link, put the same CSV and a PDF on the board: works.

## HTTPS

Caddy sits in front of nginx (`caddy` in `docker-compose.yml`, configuration `Caddyfile`). It obtains and renews the certificate for the address from `BOARD_DOMAIN` by itself; the certificates are in the volume `caddy-data`. Without `BOARD_DOMAIN` the address is `localhost` and Caddy uses its own local certificate.

Caddy redirects everything over http, including over the IP address, to `https://<BOARD_DOMAIN>` (302 while the address is provisional). The session is bound to the address: after a change of address, everyone logs in once more; old invite and group links still arrive through the redirect, guests join again. Create invite links with `BASE_URL=https://<BOARD_DOMAIN>`.

Caddy also sends `Strict-Transport-Security: max-age=31536000` and replaces `request>uri` in its default log with `(entfernt)` and drops the Referer header, so that invite and group link tokens do not reach the log (Caddy redacts Cookie and Authorization headers itself).

Check after a deploy:

- `https://<your-domain>/` loads with a valid certificate (otherwise `docker compose logs caddy`; most common causes: port 443 closed in the host's firewall, a limit of the certificate authority reached, in which case Caddy fetches the certificate later or from a second authority)
- Login: the session cookie carries `Secure`
- Board syncs (WebSocket over `wss`), file upload with a large video
- Joining via the group link

**Changing the domain:** DNS record pointing to the server, `BOARD_DOMAIN=<name>` in the server's environment, `docker compose up -d caddy`. Caddy obtains the new certificate by itself.

## Installation overlay

An installation that has its own theme, import adapter, course content and settings keeps them in a content folder that mirrors the repository tree and can be anywhere, typically in the installation's own repository ([`content-folder.md`](content-folder.md)). `npm run overlay -- --from <folder>` (or the environment variable `BOARDWALK_CONTENT_FOLDER`; without both, `overlay/` in the checkout if it exists) copies it over the checkout before the build (`scripts/apply-overlay.ts`); `npm run overlay:clean` removes exactly what was copied. A deploy that clones both repositories runs `git pull` in both, `npm run overlay:clean`, `npm run overlay -- --from <folder>`, then the build. The deploy of such an installation runs the overlay step first, then checks that every font file the theme refers to exists (`url('/…')` in `public/theme/theme.css`), then continues as above. Without an overlay the engine runs as shipped.
