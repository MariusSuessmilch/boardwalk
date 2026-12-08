# Rollback

Make a backup before every deploy. This page assumes it lies under `<backup-dir>/<YYYYMMDD-HHMMSS>/data/`:

```bash
BACKUP=<backup-dir>/$(date +%Y%m%d-%H%M%S)
mkdir -p "$BACKUP"
docker compose cp sync:/app/server/data "$BACKUP/"
```

This copies `/app/server/data` of the `sync` container (the whole volume content: `users.json`, `kurs-boards.json`, `inhalte/`, `board/`). Not included: the file with the settings and the secret, the certificates in the volume `caddy-data`, the video files under `public/board-content/<modul>/videos/`. A backup on the same server is lost with the server: keep a copy elsewhere. An installation that automates the deploy can make this backup a step of it.

---

## 1. Code rollback

Undo the faulty commit and deploy again the way your installation deploys.

```bash
# Letzten Commit identifizieren
git log --oneline -10

# Revert erstellen und pushen
git revert <sha>
git push origin <deploy-branch>
```

Then build and restart on the server (`docs/board-deploy.md`).

---

## 2. Data rollback

Restore board data from a backup (without a code change).

```bash
ssh <server>
cd /opt/boardwalk

# Verfügbare Backups auflisten
ls -lt <backup-dir>/

# Sync-Container stoppen
docker compose stop sync

# Backup einspielen (Timestamp anpassen)
BACKUP=<backup-dir>/20260420-060000
docker compose cp "$BACKUP/data" sync:/app/server/

# Sync neu starten
docker compose start sync

# Health-Check
curl -s http://localhost:3002/
```

---

## 3. Full rollback

Code rollback and data rollback combined.

```bash
# 1. Code zurücksetzen (lokal)
git revert <sha>
git push origin <deploy-branch>
# → deploy as usual

# 2. Während Deploy läuft oder danach: Daten einspielen
ssh <server>
cd /opt/boardwalk
BACKUP=<backup-dir>/20260420-060000
docker compose stop sync
docker compose cp "$BACKUP/data" sync:/app/server/
docker compose start sync
curl -s http://localhost:3002/
```

---

## Note on user data

`server/data/users.json` is included in the backup. After a data rollback,
new users (created after the backup time) are no longer present
→ run `npm run auth:add` again if needed.

## Note on board data

The backup contains `server/data/board/` (Y.Docs, archives, snapshots, assets). Single rooms
or generations can be restored more selectively via `docs/runbooks/board-reset.md`.
`server/data/rooms/` can hold room files of an earlier version of the board; they are no longer
read, but stay in the volume and in the backup.
