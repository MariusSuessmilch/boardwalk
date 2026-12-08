# Board reset

The board (Hocuspocus, `server/board/`) does not reset in place but creates a new **generation** of the work document (`<courseId>/arbeit@<n>`, for courses other than the one with `rootFolder` `<courseId>/<modul>/arbeit@<n>`). The old generation is archived. A board is (room, module): every reset applies to exactly one board, the other boards of the room stay. Details: `docs/board-protocol.md`, section „Reset über Generationen“.

**The template (`vorlage`) and all course boards (`k-…`) are exempt:** they stay permanently. `reset-all` skips them, the cleanup does not delete their archives in `backups/`, and `POST /board/rooms/vorlage/reset` or `…/k-…/reset` answers `409` („Vorlage und Kurs-Boards werden nicht zurückgesetzt“, template and course boards are not reset). If a course board really has to become empty, create a new one; to remove one: `docs/runbooks/course-boards.md`.

## No automatic reset

Boards are never reset automatically. The sync server has no scheduled job that resets boards; a reset happens only by hand (user administration, „Board zurücksetzen“, or `POST /board/rooms/<courseId>/reset`, see below). A reset deletes only work content and the quiz, not user data (`users.json`), not the course state (hidden slides, timer). The quiz consists of the entries `quiz` and `quizStand` in the course document and the file `quiz.json` including `quiz.json.kaputt-*` of the board (names and answers); afterwards every quiz is at „bereit“ (ready).

---

## Manual reset

```bash
# Session-Token des Trainers: Cookie `session` in den Entwicklertools des Browsers (HttpOnly, per Skript nicht lesbar)
TOKEN="<trainer-session-token>"

# Automation-Board eines Raums
curl -X POST https://<your-domain>/board/rooms/<courseId>/reset \
  -H "Authorization: Bearer $TOKEN"

# Board eines anderen Moduls im selben Raum
curl -X POST "https://<your-domain>/board/rooms/<courseId>/reset?modul=<modul>" \
  -H "Authorization: Bearer $TOKEN"

# Alle Boards (jeder Raum, jedes Modul)
curl -X POST https://<your-domain>/board/rooms/reset-all \
  -H "Authorization: Bearer $TOKEN"
```

It also works in the board without curl: trainers open the board of the room via the address `/?modul=<modul>` (the menu now leads only to templates and course boards, which cannot be reset), then ☰ → user management → „Board zurücksetzen“ (reset board); this resets exactly the open board.

Only the role `trainer` (role from `users.json`). Response per board: `courseId`, `modul`, `previousGeneration`, `generation`, `archiveFile` (archive of the old generation), `closedConnections`, `removedAssets`. `404` means: the board has no documents, `400`: invalid module. Connected participants of this board immediately see an empty board and every quiz at „bereit“; hidden slides and timer stay.

---

## What is where

In the sync container under `/app/server/data/board/<courseId>/` (Docker volume `auth-data`; template and course boards sit as `vorlage/` and `k-…/` in the same folder); boards of courses other than the one with `rootFolder` have the same files (without `assets/`) in the subfolder `<courseId>/<modul>/`:

```
kurs.bin                       Kurs-Zustand inkl. session.arbeitGeneration
arbeit.bin | arbeit@<n>.bin    aktuelle Generation (nur eine)
backups/arbeit@<n>-<ISO>.bin   archivierte Generationen (Generation 0: arbeit-<ISO>.bin), 90 Tage
snapshots/<doc>-<ISO>.bin.gz   Snapshots (gzip): stündlich bei Änderung; ab 24 h nur der letzte je (UTC-)Tag; 7 Tage
assets/<sha256>.<ext>          hochgeladene Dateien des Raums (alle Boards des Raums)
quiz.json                      Durchlauf der Quizze des Boards (Namen, Antworten); ein Reset löscht sie
<modul>/                       Board eines anderen Moduls, z. B. <modul>/
```

```bash
docker exec $(docker compose ps -q sync) ls -la server/data/board/<courseId> server/data/board/<courseId>/backups
```

The reset deletes uploaded files (images, PDFs, videos, text, Office) that no board of the room references any more. A restored archive therefore shows notes and drawings, but no images and files any more. The server deletes archives in `backups/` after 90 days (hourly cleanup, `server/board/cleanup.ts`); if you need one for longer, copy it out of the container beforehand.

`server/data/rooms/` can hold room files of an earlier version of the board. They are no longer read and stay untouched in the volume.

---

## Restore an archived generation

An archive becomes the current generation by being placed under its file name. First read out `n`, then stop the sync container (otherwise a loaded document overwrites the file), copy, start:

```bash
ssh <server>
cd /opt/boardwalk
C=<courseId>          # Board eines anderen Moduls: C=<courseId>/<modul>
# aktuelle Generation n aus kurs.bin
docker exec $(docker compose ps -q sync) node -e "const Y=require('yjs');const d=new Y.Doc();Y.applyUpdate(d,require('fs').readFileSync('server/data/board/$C/kurs.bin'));console.log(d.getMap('session').get('arbeitGeneration')??0)"
docker compose stop sync
# docker compose cp geht auch bei gestopptem Container; Ziel: n = 0 → arbeit.bin, sonst arbeit@<n>.bin
docker compose cp "sync:/app/server/data/board/$C/backups/<archiv>.bin" ./archiv.bin
docker compose cp ./archiv.bin "sync:/app/server/data/board/$C/arbeit@<n>.bin"
docker compose start sync
```

Clients reconnect afterwards and load the restored state.

---

## Restore a snapshot

Snapshots are stored gzip-compressed in `snapshots/` (`kurs-<ISO>.bin.gz`, `arbeit-<ISO>.bin.gz` for generation 0, `arbeit@<n>-<ISO>.bin.gz`). Older snapshots end in `.bin` and are uncompressed; those are copied directly. As with the archive: stop the container, unpack, place under the file name of the document, start:

```bash
docker compose stop sync
docker compose cp "sync:/app/server/data/board/$C/snapshots/<snapshot>.bin.gz" ./snapshot.bin.gz
gunzip -c ./snapshot.bin.gz > ./dokument.bin
# kurs.bin bzw. arbeit.bin (Generation 0) / arbeit@<n>.bin
docker compose cp ./dokument.bin "sync:/app/server/data/board/$C/<doc>.bin"
docker compose start sync
```

Whole volume from the deploy backup: `docs/runbooks/rollback.md`.
