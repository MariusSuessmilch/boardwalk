# Course boards: operation

Course boards are dedicated, permanent boards per module and group (room `k-<datum>-<modul>-<6 Hex>`), created from the template (room `vorlage`). Participants join via the group link `/g/<token>`. Structure and protocol: `docs/board-protocol.md`, section "Course boards". Code: `server/board/kurs-boards.ts`, `inhalte.ts`, `kopie.ts`, `kurs-board-routes.ts`.

## Where the data is

Everything is in the Docker volume `auth-data` (in the sync container `/app/server/data/`). The only copy besides the live data is the backup you make before a deploy (`docs/runbooks/rollback.md`). **Keep a backup outside the server as well**: if the server or its disk is lost, all course boards, files and quiz runs are lost with it.

| Path                             | Content                                                                                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `kurs-boards.json`               | Metadata of all course boards: name, module, trainer, group, slide set version, creator, group link (token in plain text, version)            |
| `inhalte/<modul>@<12 Hex>/`      | frozen slide set (manifest, slide HTML, images), shared by all boards with this version                                                       |
| `board/k-<datum>-<modul>-<hex>/` | Documents and `assets/` of the board, as for every room (course with `rootFolder`: in the room folder, otherwise in the subfolder `<modul>/`) |
| `board/vorlage/`                 | the template, one board per module                                                                                                            |

**`quiz.json`** (in the board's folder, for the course with `rootFolder` in the room folder, otherwise in the subfolder `<modul>/`): run of the quizzes of this board with the **names and answers** of the participants. It is created with the first answer, is limited to the current run per quiz and stays until someone resets the quiz (button on the card) or the board is removed (deleted in the interface or by hand, see below); a board reset deletes it as well (`docs/runbooks/board-reset.md`). A copy of the template does not take it along. Snapshots and archive do not contain it. If it is not readable, the server sets it aside as `quiz.json.kaputt-<Zeit>` (log error `Quiz-Ablage nicht lesbar, beiseitegelegt; starte leer`) and starts empty; these files contain the same data, stay until reset or removal, and can be looked at by hand (JSON) or deleted.

No reset touches the template and course boards (`docs/runbooks/board-reset.md`). Their archives in `backups/` stay, assets without a reference are cleaned up by the hourly cleanup after 24 h, as everywhere.

```bash
docker exec $(docker compose ps -q sync) sh -c 'ls server/data/inhalte server/data/board | head -50; cat server/data/kurs-boards.json | head -60'
```

## Creating fails

| Message in the panel                            | Status | Cause and remedy                                                                                                                                                |
| ----------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Could not fetch the slides of this course. …"  | 502    | When creating, the sync container fetches the manifest and all files of the module over HTTP. See below.                                                        |
| "Could not create the board from the template." | 500    | Copying the template failed (disk full, file not readable). Cause in the log: `Kurs-Board: Kopie der Vorlage fehlgeschlagen`. Nothing is left behind.           |
| "Could not create the board."                   | 500    | Entry in `kurs-boards.json` cannot be written (permissions, disk, or the file is unreadable and is never overwritten). The copied room folder is removed again. |
| 400 with `feld`                                 | 400    | Input invalid (module, date `YYYY-MM-DD`, trainer or group 1 to 40 characters without control characters).                                                      |

**Checking a 502.** Log with the reason: `docker compose logs sync 2>&1 | grep "Folien einfrieren"`. Usually `HTTP 404/…` or `fetch failed` for `<basis>/board-content/<modul>/manifest.json`; the German log text `Datei fehlt oder ist nicht lesbar: /board-content/…` (file missing or not readable) means the manifest names a file that the web container does not serve.

1. The source is determined by `INHALT_BASE_URL`, otherwise (the sync image has no `public/`) `http://web:8080`. In `docker-compose.yml`, `INHALT_BASE_URL=http://web:8080` is set, nginx's internal port 8080 (second `server` block in `nginx.conf`, only `/board-content/`, no session needed there, no port to the outside), because on port 80 `/board-content/` needs a session; change it only if the slides are located elsewhere.
2. Reachable from the sync container? `docker exec $(docker compose ps -q sync) wget -qO- http://web:8080/board-content/<modul>/manifest.json | head -c 200`
3. Is the web container running and does the image contain `board-content/<modul>/`? `docker compose ps`, `docker compose exec web ls /usr/share/nginx/html/board-content`. After an import without rebuilding the web image, the module is missing.

## New slides on an existing board

A course board keeps the slides from the time it was created. After the course was corrected and deployed, staff bring the current slides to a board: ☰ → "Course boards …" → "Update slides" at the board (trainers on every board, freelancers only on boards they created). The group link, notes, drawings and quiz results stay, notes move with their slide, and notes of removed slides move below the board. Open pages reload when the person is not typing. The old version folder in `inhalte/` is removed ten minutes later if no board uses it. Protocol: `docs/board-protocol.md`, "Updating the slides".

## Deleting a course board

**In the interface (normal way).** ☰ → "Course boards …" → "Delete" at the board → type the exact name of the board → "Delete for good". Trainers see the button on every board, freelancers only on boards they created; participants and guests cannot delete. Templates cannot be deleted. Notes, drawings, files and quiz results (with names) of the group are removed and cannot be restored (the deploy backups in `<backup-dir>/` may still hold a copy: old backups are only removed at the next successful deploy, so copies can be older than 7 days, see `rollback.md`). The group link stops working at once, guests on the board are disconnected at once; after a reload of the board they see the not-signed-in screen, and the group link shows "This link no longer works.". Images that were pasted from the deleted board into other boards stop working there. Whoever deletes the board they are looking at lands on the template.

What the server does, in this order: removes the entry from `kurs-boards.json` and remembers the id there (key `geloescht`, ids are never reused), closes all connections of the board and unloads its documents without writing them back, removes the folder `board/<id>/`, removes `inhalte/<stand>/` if no other board uses the same version. The log has one line `Kurs-Board gelöscht` (board id, module, role, result).

If the interface says "The board is deleted, but its files could not be removed. …", the board is already unreachable, but the folder is still on the disk. Find the cause in the log (`docker compose logs sync 2>&1 | grep "Dateien nach dem Löschen nicht entfernt"`, it names the board id) and remove the folder by hand: `docker compose exec sync rm -rf server/data/board/<id>`. Nothing else is needed; the entry is gone and the folder is only an orphan.

**By hand (fallback)**, for example if the interface is not reachable. The server keeps `kurs-boards.json` in memory and writes it back completely on every change; so only change the file while the sync container is stopped.

```bash
cd /opt/boardwalk
ID=k-<datum>-<modul>-<hex>
docker compose stop sync
# 1. Eintrag entfernen (Backup der Datei zuerst); Beispiel mit node im Container
docker compose run --rm --no-deps sync node -e "
const fs=require('fs');const f='server/data/kurs-boards.json';
fs.copyFileSync(f,f+'.bak');const d=JSON.parse(fs.readFileSync(f,'utf8'));
delete d.boards['$ID'];fs.writeFileSync(f,JSON.stringify(d,null,2))"
# 2. Dokumente und Assets des Boards
docker compose run --rm --no-deps sync rm -rf server/data/board/$ID
docker compose start sync
```

- Afterwards, guests of this board report `unknown-user`, the group link `404`, and the board disappears from the list. If the room folder is left in place, it counts as orphaned.
- With the folder `board/$ID`, `quiz.json` and any set-aside `quiz.json.kaputt-*` (names and answers of the quiz) disappear as well.
- Delete the folder `inhalte/<stand>/` only if no other course board has the same `stand` (`grep '"stand"' server/data/kurs-boards.json`).
- Also add the id to the list `geloescht` in `kurs-boards.json` (create it as `"geloescht": ["<id>"]` next to `boards` if it is missing), so the id is never handed out again.
- If the file is not readable (broken JSON), creating fails; the server never overwrites it. Then repair it from the deploy backup or by hand.

## Disk space: slide versions

A version contains the manifest, slide HTML and images of the module, but no MP4 and no large interactive files. Measured on one installation, a course of about 100 slides came to 2 to 6 MB (its content folder was 47 MB, of which 14 MB videos and 30 MB interactive files that do not go into the version). A new version is created only if the manifest has changed (after a new import). In addition, a board costs its documents and images (quota 500 MB of assets per room).

```bash
docker exec $(docker compose ps -q sync) du -sh server/data/inhalte/* server/data/board/k-*
```

## Disk space: files on the board

Everyone with write access puts files on the board: videos up to 50 MB, images and PDFs up to 20 MB, Office up to 20 MB, text and code up to 5 MB. Per room, 500 MB still applies (`413`; the board says "This board has no storage space left. Please tell your trainer."), which is enough for about ten videos. Every course board is its own room with its own quota and **copies all files of the template when it is created** (videos too): if the template holds 200 MB of videos, every new course board costs 200 MB of disk. Check the free space before creating many boards and before a deploy; files that no board references any more are cleaned up by the hourly cleanup after 24 h.

```bash
df -h /var/lib/docker
docker exec $(docker compose ps -q sync) sh -c 'du -sh server/data/board/*/assets server/data/board/*/*/assets 2>/dev/null | sort -h | tail -20'
```

## Port 3002 only on 127.0.0.1

The group link limits requests per IP (120 per minute). The IP comes from `X-Real-IP`, which counts only when the request comes from a loopback or private network address and which nginx sets and overwrites (behind Caddy it takes the browser address from `X-Forwarded-For`, trusted only from the Docker network). Anyone who could address port 3002 directly from such a network could choose `X-Real-IP` freely and bypass the limit. That is why `docker-compose.yml` publishes the sync server only on the local address of the host; the port is needed only for healthchecks and troubleshooting from the host (nginx reaches `sync:3002` over the Docker network):

```yaml
ports:
  - '127.0.0.1:3002:3002'
```

Check from outside: `curl -m 5 http://<server-ip>:3002/` must not answer. The firewall (`ufw status`, cloud firewall) is no substitute for this: Docker bypasses `ufw` for published ports.
