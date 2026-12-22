# Hosting Boardwalk on your own server

This guide is for someone with a small Linux server and a domain name, who lets a coding agent run the commands over SSH. It covers the first start, the first trainer, HTTPS, updates and backups. To run the board only on your own computer or in one network, you need none of this: `npm start` does it, see [`agents/building-a-course.md`](agents/building-a-course.md).

Most of it was checked by building and running the same Docker Compose stack on a laptop, with the domain `localhost`. What could not be checked without a real server and domain is marked "not tested" below.

## What you need

- **A Linux server** that you can log in to with SSH and that can run Docker. Measured on the stack: the sync server uses about 105 MB of memory when idle, Caddy about 85 MB, the web server about 20 MB. The images take about 1.6 GB of disk. Building the images took about one minute on a laptop. A server with 2 GB of memory and 20 GB of disk is comfortable. Participants' files (images, PDFs, videos) are stored on the server, up to 500 MB per course board room. A server with 1 GB of memory may need swap space for the build (not tested).
- **Docker Engine with the Compose plugin.** Check with `docker compose version`. The stack was tested with Docker 29 and Compose 5. Install Docker by the instructions for your Linux system on docs.docker.com (not tested here).
- **Git**, to get this repository onto the server.
- **A domain name** with an A record that points to the server's IP address (and an AAAA record if the server has IPv6). Wait until the name resolves before you start Caddy, otherwise it cannot get a certificate.
- **Ports 80 and 443 open to the internet** in the server's firewall and at the hosting provider. Port 80 is needed to get the certificate and to redirect to HTTPS. Nothing else needs to be open except SSH.
- **No domain yet?** The service sslip.io turns any IP address into a name: for the address `203.0.113.10` the name `203-0-113-10.sslip.io` points to it, free and without an account. You can use that as `BOARD_DOMAIN`. Its limits: the name belongs to a third party and stops working if that service does, and the certificate authority limits how many certificates it issues for names under a shared domain, so the certificate can be delayed or refused (not tested). Use your own domain for anything that is to last.

## The files and the settings

The repository holds everything the server needs:

| File                 | What it does                                                                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.yml` | Starts three containers: `caddy` (HTTPS, ports 80 and 443), `web` (the built app and the slides, no port to the outside) and `sync` (accounts, real-time documents, files, quiz; port 3002 only on the server's own loopback address). |
| `Caddyfile`          | Caddy's configuration: gets and renews the certificate, redirects `http` to `https`, passes everything to `web`, keeps tokens out of its log.                                                                                          |
| `nginx.conf`         | The web server's configuration: serves the app, passes `/auth/`, `/board/` and `/board-ws` to `sync`, serves `/board-content/` only to signed-in people.                                                                               |
| `Dockerfile`         | Builds the app and the two images.                                                                                                                                                                                                     |

The settings are environment variables that `docker-compose.yml` reads. Compose reads them from the shell that runs it, or from a file named `.env` in the same folder as `docker-compose.yml`. I tested with exported variables. The `.env` file is the standard Compose way and was not used in the test. Keep that file private and out of Git.

| Variable          | Required | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BOARD_DOMAIN`    | yes      | The public address without `https://`, for example `board.example.org`. Caddy gets the certificate for it, and the server accepts requests that come from `https://<BOARD_DOMAIN>`.                                                                                                                                                                                                                                                                                                                 |
| `AUTH_SECRET`     | yes      | A long random secret, at least 32 characters, that signs the sessions. Create one with `openssl rand -hex 32`. Keep it, and give the same value on every start. A secret that is set but shorter than 32 characters stops the server at start. If it is missing, Compose warns `The "AUTH_SECRET" variable is not set` and the server makes up a secret of its own and stores it in its data. Do not rely on that. If you change it, everyone is signed out (checked). The invite links stay valid. |
| `INVITE_TTL_DAYS` | no       | How many days a newly issued invite link works. Default 14.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `BOARD_UPLOADS`   | no       | `on` (default) or `off`. With `off` the server refuses every upload of a course (403, the message names this setting); reading and published versions keep working.                                                                                                                                                                                                                                                                                                                                 |
| `BOARD_LANGUAGE`  | no       | Default language of the interface and of messages: `en` (default) or `de`. Each person can switch for their browser. After a change, rebuild with `docker compose up -d --build`.                                                                                                                                                                                                                                                                                                                   |

Two more things that you set per command, not in the environment of the stack:

- **`BASE_URL`** is read by the command line tool (`server/cli.ts`) to print complete invite links. Give it as `https://<BOARD_DOMAIN>` in each command that creates a link, see below. The stack itself does not need it.
- **Inside the stack** Compose sets `NODE_ENV=production`, `INHALT_BASE_URL=http://web:8080` (the sync server fetches slide files from the web container) and the data folder `/app/server/data`. Leave them alone.

`LOG_LEVEL` (default `info`) is read by the server but not passed on by `docker-compose.yml`.

## First start

On the server:

```bash
git clone <address-of-this-repository> boardwalk
cd boardwalk
export BOARD_DOMAIN=board.example.org
export AUTH_SECRET=$(openssl rand -hex 32)
docker compose up -d --build
```

Write the generated secret down somewhere safe, or put both lines into the `.env` file instead of exporting them (`echo $AUTH_SECRET` shows it). Later `docker compose` commands in a new shell need the same two values, or the `.env` file, otherwise Compose starts the stack with a blank secret and an empty domain.

The first start builds the images, which takes about a minute, then starts the three containers. Check them after ten seconds:

```bash
docker compose ps
```

`sync` and `web` should say `healthy` and all three should be `Up`. Then check the course list, which is what the server reads at start:

```bash
docker compose exec sync wget -q -S -O /dev/null http://127.0.0.1:3002/ 2>&1 | grep -i x-courses
```

The answer is `X-Courses: <n>`, the number of courses in this copy. It must be at least 1. At 0 the server has no usable course list and **nobody can open any board**. The log line `Course index loaded` in `docker compose logs sync` names the courses. Fix the course files (see the course guide) and restart `sync`.

## The first trainer

```bash
docker compose exec -e BASE_URL=https://board.example.org sync npx tsx server/cli.ts seed --email you@example.com --name "Your Name"
```

The command prints an invite link such as `https://board.example.org/auth/invite?token=…`. Open it in a browser: you are signed in and land on the board. The cookie is `HttpOnly` and `Secure` (checked). The link works as often as you like for 14 days.

Everyone else gets an account from the same tool, with a role of `trainer`, `freelancer` or `teilnehmer` (participant):

```bash
docker compose exec -e BASE_URL=https://board.example.org sync npx tsx server/cli.ts add-user --email anna@example.com --name Anna --role trainer
docker compose exec sync npx tsx server/cli.ts list-users
```

Participants do not need accounts: a trainer creates a course board under ☰ → "Course boards …" and shares its group link. Boardwalk does not send e-mail. You hand the links over yourself.

## HTTPS

Caddy gets a certificate for `BOARD_DOMAIN` from a public certificate authority and renews it, with no further action. The certificates are kept in the volume `caddy-data`. Caddy redirects every `http://` request, also to the IP address, to `https://<BOARD_DOMAIN>` (checked: the answer is a 302 redirect) and sends the header `Strict-Transport-Security`.

With a real domain, check these in this order if the page does not load (not tested with a public certificate authority):

1. The name resolves to the server: `getent hosts board.example.org` on the server shows its address.
2. Ports 80 and 443 are open in the firewall and at the provider.
3. `docker compose logs caddy` shows why the certificate was not issued. The common causes are a name that does not resolve yet and a closed port 80.
4. Caddy retries by itself. Do not delete the `caddy-data` volume, because repeated requests for new certificates run into the authority's limits.

For a test without a domain, `BOARD_DOMAIN=localhost` works: Caddy then makes a certificate of its own, which the browser warns about (checked).

## Courses

Courses are built into the server: the finished course folders `public/board-content/<id>/` and `server/board-content/<id>/` are part of the repository, and the images are built from them. The repository ships the demo course. To add your own course, build it as described in [`agents/building-a-course.md`](agents/building-a-course.md) on your own machine and keep the generated files in your content folder ([`content-folder.md`](content-folder.md)), outside this repository. On the server, clone the engine and your content folder, run `npm run overlay -- --from <folder>` in the engine clone, then build and update as below. You do not need to commit your courses into the clone. A second way needs no rebuild: your coding agent builds the course on its own machine and pushes it to the running server with `npm run push` (an API key with the rights `read` and `content:write`, see [`agents/building-a-course.md`](agents/building-a-course.md)). The server checks every file, keeps the upload as a draft, and on publish turns it into an immutable version; nobody is disconnected. Both ways work side by side, also for one course: when an uploaded course has the id of a built-in course and a current version, the uploaded one is used, and "Back to the built-in version" in the settings (section "Courses") goes back. `BOARD_UPLOADS=off` switches the upload API off.

**Limits of the upload.** One publish runs at a time on the server (up to 8 wait, then the push gets 429, try again later). A course keeps at most 200 versions and the installation at most 100 uploaded courses; an upload that would go beyond says so. A key may run four uploads at the same time and 500 MB in ten minutes. Versions share the bytes of the draft (hard links), so a version costs little disk beyond what the draft already holds; the version folders and the draft must be on the same volume for that (else the files are copied). **Deleting a version:** in the settings, section "Courses", "Delete" next to a version that is not active and that no course board shows, or `DELETE /api/v1/courses/<id>/versions/<version>` with a key. The version folder and its staff guide go with it. **The headers on uploaded files:** everything under `/board/inhalt/` and `/board-content/` is sent with `Content-Security-Policy: sandbox; default-src 'none'`, `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: same-origin`, and HTML and scripts there as `text/plain`. Opening such a file directly in a browser tab shows text and runs nothing; the board loads these files itself. If you put another proxy in front of nginx, do not strip or replace these headers. With `BOARD_UPLOADS=off` you can still switch the current version in the settings, so a bad version can be taken back.

**A `courses.json` that does not load.** If the file exists but cannot be read (cut off, wrong content, a version name of another form), the server logs `courses.json … invalid` at start, lists no uploaded courses, and refuses every change of uploaded courses with 503 (`registry-broken`) that names the file. Nothing is deleted and the file is not overwritten, so you can repair it. Published version folders keep a marker file `.version.json`; the cleanup never deletes a folder with it. To restore: stop `sync`, copy `courses.json` back from a backup (or, without a backup, remove the damaged file: the courses then are not listed and have to be created again; their folders in `inhalte/` and `drafts/` stay and a push of the same course under the same id gives the same versions), start `sync`. Check the log for the line above.

## Updates

On the server, in the folder of the clone, with the same two settings as before:

```bash
git pull
docker compose up -d --build
```

With a content folder ([`content-folder.md`](content-folder.md)) run `npm run overlay:clean` before `git pull`, and `npm run overlay -- --from <folder>` after it (pull your content folder first), then build.

Compose rebuilds the images that changed and replaces only the containers whose image changed. The data volume is not touched (checked: accounts and course boards were still there after the containers were replaced).

What happens to people on the board:

- Replacing `sync` closes the open connections for several seconds. The board shows a notice that the server cannot be reached and connects again by itself. Work that the browser could not send yet is kept in the page and sent after the connection returns. Stopping the server first saves the board documents to disk (the log says `SIGTERM received, saving board documents`).
- People stay signed in as long as `AUTH_SECRET` is the same. If it changed, they have to open their invite link again.
- Existing course boards keep the slides they had until a trainer presses "Update slides" for them in the panel "Course boards". The template shows the new slides. Course boards created after the update get the new ones.

Update when nobody is working in a session. I did not test a restart with a participant typing a note.

## Backup and restore

All data of the board is in one Docker volume, `auth-data`, which the `sync` container sees as `/app/server/data`:

| What               | Content                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `users.json`       | The accounts, their invite links and, if you set no `AUTH_SECRET`, the server secret.                                                          |
| `kurs-boards.json` | The course boards and their group links.                                                                                                       |
| `inhalte/`         | The frozen slide sets of the course boards, and the published versions of uploaded courses.                                                    |
| `courses.json`     | The uploaded courses: their versions and which one is current. Back it up with the rest; a damaged file stops all changes of uploaded courses. |
| `drafts/`          | The drafts of uploaded courses (what a push has sent, not yet published).                                                                      |
| `guides/`          | The staff trainer guides of the versions of uploaded courses.                                                                                  |
| `board/`           | The board documents, the uploaded files and the snapshots, per room.                                                                           |

There is **no automatic backup and no copy off the server**. If the server is lost, the data is lost. You need to make copies and move them to another machine yourself.

Make a backup. Stopping `sync` for a moment makes sure that the files are consistent, because it saves everything on the way down:

```bash
docker compose stop sync
docker compose cp sync:/app/server/data ./backup-2026-11-22
docker compose start sync
```

The folder `backup-2026-11-22` now holds the data. Copy it to another machine, for example with `rsync -a backup-2026-11-22 you@other-host:backups/`, and do this regularly, for example daily with `cron` (the `rsync` step and the schedule were not tested). Delete old copies yourself. The data grows with the files that people put on the boards.

Restore on a server with the same stack (checked, including starting from an empty volume):

```bash
docker compose stop sync
docker compose cp ./backup-2026-11-22/. sync:/app/server/data
docker compose start sync
```

Check afterwards with `docker compose exec sync npx tsx server/cli.ts list-users` and by opening a course board. Restore with the `AUTH_SECRET` that was in use before, or people open their invite links again. Restore only into a stopped `sync`: a running server can write its memory over the restored files.

The certificates in `caddy-data` are not part of this backup and do not need to be. Caddy gets them again.

## Invite links and sessions

- An invite link is valid for 14 days from issue (`INVITE_TTL_DAYS`). It can be used as often as you like in that time, for example on several devices. An expired link answers with a message that asks for a new one.
- To issue a new link, for a lost or expired one, run `reissue-invite`. The old link stops working at once and the person's sessions end:

  ```bash
  docker compose exec -e BASE_URL=https://board.example.org sync npx tsx server/cli.ts reissue-invite --email anna@example.com
  ```

- A session lasts 30 days and renews itself: anyone who opens the board at least once in 30 days stays signed in.
- `docker compose exec sync npx tsx server/cli.ts end-sessions --email anna@example.com` ends all sessions of one person and keeps the link valid.
- The group link of a course board is not an invite link. A trainer can copy it again or replace it in the panel "Course boards" of the board. Replacing it locks out everyone who joined with the old one.
- More about lost links and changing the secret: [`runbooks/auth-recovery.md`](runbooks/auth-recovery.md).

## The theme of your installation

Without further files the board has the default look, with the font Atkinson Hyperlegible Next. To give the installation your own colours and font, put a folder `public/theme/` into the clone **before the build** (best through your content folder, see [`content-folder.md`](content-folder.md)), with a file `theme.css` and the files it refers to (fonts, a logo) next to it or elsewhere under `public/`. The file may set `--board-font`, declare `@font-face` rules and set the `--board-*` and `--ui-*` colour variables. After adding it, run `docker compose up -d --build`. Checked: a `theme.css` with one line was served at `/theme/theme.css` after the rebuild, and an empty stylesheet was served before. A slide with its own fonts keeps them.

## Logs and checks

```bash
docker compose logs -f sync        # the server; stop with Ctrl+C
docker compose logs --tail 50 caddy
docker compose ps                  # state and health of the containers
```

The log of the sync server has one JSON line per request with a request id. It does not contain invite or group link tokens or e-mail addresses. Docker keeps at most five files of 10 MB per container. `X-Courses` from "First start" is the quick check that the course list is loaded.

## What is not there yet

- A one-command installer. Today you clone, set two variables and run Compose.
- Published container images. Every server builds its own.
- Uploading from the browser. Uploading a course to a running server works through the API and `npm run push` only.
- A backup to a second location, and a restore command. You copy the folder yourself.
- E-mail. Invite links are printed by the command and handed over by you.
- A check that the sync server is reachable from outside through your firewall: do it yourself with `https://board.example.org/` in a browser.
