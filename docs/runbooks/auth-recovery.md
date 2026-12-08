# Auth Recovery

What ends what:

| Goal                      | Way                                      | Sessions of the user | Invite link                           |
| ------------------------- | ---------------------------------------- | -------------------- | ------------------------------------- |
| Replace the link (lost)   | `reissue-invite` or the admin panel (§1) | end                  | old one invalid, new one has a period |
| Only end the sessions     | `end-sessions` (§6)                      | end                  | stays valid                           |
| Remove the user           | `remove-user` or the admin panel (§5)    | end (401)            | invalid                               |
| Rotate `AUTH_SECRET` (§3) | new secret, recreate the container       | all end              | **stay valid**                        |

Open board connections (WebSocket) stay in all cases until they reconnect. When reconnecting, the browser fetches a WebSocket token (`GET /auth/ws-token`, valid for two minutes, bound to the `sessionVersion`); after the sessions were ended it does not get one.

The `session` cookie is HttpOnly, scripts in the browser cannot read it. Sessions slide: every load of the board calls `/auth/status`, which renews a valid session with fewer than 15 days left into a fresh 30-day token (with the current `sessionVersion`); cookies from before this change are renewed into the new format on the next load. So the session of anyone who opens the board at least once in 30 days does not end. A token issued for another role than the stored one (after a role change) is not renewed and runs out.

## 1. User lost the invite link, or the link has expired

Opening someone else's invite link while signed in (for example to test a participant's link) does not replace your session: a page says who is signed in and offers „Zum Board, angemeldet bleiben“ or „Zum anderen Konto wechseln“. Your own link while signed in renews your session as before.

Invite links are valid for 14 days from issue (`INVITE_TTL_DAYS`, see below) and can be used any number of times until then, for example on several devices. An expired link answers with HTTP 410 and „Dieser Einladungslink ist abgelaufen. Bitte bei der Kursleitung einen neuen Link anfordern.“; nobody is logged in by it.

Issue a new link: in the admin panel (user management, 🔗 „Neuen Link ausstellen“ at the user, trainers only) or by CLI:

```bash
# Lokal (Dev)
npm run auth:reissue-invite -- --email anna@example.com

# Auf dem Server
ssh <server>
cd /opt/boardwalk
docker exec -e BASE_URL=https://<your-domain> $(docker compose ps -q sync) \
  npx tsx server/cli.ts reissue-invite --email anna@example.com
```

Reissuing creates a new token with the full period. The old link stops working at once and all sessions of the user end; the user logs in again with the new link (open it in the browser, not with curl). Role and room stay. The command prints „Gültig bis“ (valid until), as `seed` and `add-user` do.

`add-user` does not help here: for an existing e-mail address it fails with „existiert bereits“ and prints no link. `list-users` prints no links (only e-mail, name, role, course, module). Links appear only in the output when creating and when reissuing.

**Changing the period:** `INVITE_TTL_DAYS` (days, default 14) applies to every newly issued link. `docker-compose.yml` passes it through to the sync container (empty = 14); set it in the server's environment and recreate the container. For a single CLI call, `docker exec -e INVITE_TTL_DAYS=30 …` works.

**Transition:** users without `inviteExpiresAt` get the full period from the first successful read of `users.json` (the sync server reads it at start), written to the file. So after the deploy of this change every existing link stays valid for 14 more days and then expires; those users need a reissued link after that.

For a new account, `add-user` prints the link right away; set `BASE_URL=https://<your-domain>` so that it carries the public address:

```bash
docker exec -e BASE_URL=https://<your-domain> $(docker compose ps -q sync) \
  npx tsx server/cli.ts add-user --email anna@example.com --name Anna --role teilnehmer
```

---

## 1a. Renew the group link of a course board (or it was lost)

Participants of a course board have no account but join via the group link `/g/<token>`. It is not generated with the CLI.

**Lost link:** renew nothing. In the board, open the panel „Kurs-Boards“ (☰ → „Kurs-Boards …“) and use „Link kopieren“ (copy link) on the board. The server keeps the token in plain text in `kurs-boards.json`, so the link can still be read out. Without the interface: `GET /board/kurs-boards` (trainer or freelancer) returns `link.token` for each board; the link is `https://<your-domain>/g/<token>`.

**Renew if the link has fallen into the wrong hands** (passed on outside the group, participants are to be kept out):

- What happens: new token, the old link reports „unbekannt“ (unknown, 404). All previous guest sessions of the board lose their account and all open guest connections are closed. Anyone who is only staff stays connected. The contents of the board stay unchanged.
- Afterwards: give the new link to the group. Whoever opens it enters their name again and is back in; their own notes are in the board (they do not depend on the session).
- Who may: trainers always, freelancers only for boards they created themselves (otherwise 403).
- In the board: panel „Kurs-Boards“, „Link erneuern“ (renew link) on the board, and confirm the prompt. Without the interface via `curl` with the session token of the trainer (cookie `session`; it is HttpOnly, so copy it from the browser's developer tools):

```bash
TOKEN="<trainer-session-token>"
# Board-ID aus der Liste
curl -s https://<your-domain>/board/kurs-boards -H "Authorization: Bearer $TOKEN"
# Link erneuern, Antwort enthält link.token und link.version
curl -s -X POST https://<your-domain>/board/kurs-boards/<board-id>/link -H "Authorization: Bearer $TOKEN"
```

---

## 2. User session expired or lost

A session ends 30 days after its last renewal, that is when the person has not opened the board for 30 days (or earlier through §5, §6, a reissued link or a role change at the end of the session). As long as the invite link is valid, the user simply opens it again. If it has expired or is gone, issue a new link (§1).

```bash
# Alle User auflisten (E-Mail, Name, Rolle, Kurs, Modul; ohne Links)
npm run auth:list

# Oder auf dem Server
docker exec $(docker compose ps -q sync) npx tsx server/cli.ts list-users
```

---

## 3. AUTH_SECRET compromised: rotate the secret

If the `AUTH_SECRET` has become known, all sessions must be invalidated.

```bash
# 1. Neues Secret generieren
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2. Auf dem Server: .env aktualisieren
ssh <server>
cd /opt/boardwalk
nano .env   # AUTH_SECRET=<neues-secret> setzen

# 3. Sync-Container neu anlegen (ein einfaches restart liest die Umgebung nicht neu ein)
docker compose up -d --force-recreate sync

```

Group links are not affected (their token is in `kurs-boards.json`, not in the secret): guests only have to open the link once more and enter their name.

Whoever knows `AUTH_SECRET` can forge valid session tokens for any user. A rotation makes all sessions invalid, but **not** the invite links: their tokens are random values in `users.json` and do not depend on the secret.

Afterwards all existing session cookies (and WebSocket tokens) are invalid. On their next board visit users see „Nicht angemeldet“ and open their invite link again; while it is valid, that works without a new link.

If invite links have also fallen into the wrong hands (for example `users.json`, a deploy backup under `<backup-dir>/`, or logs with `/auth/invite?token=…`), reissue the links (§1), per user:

```bash
for email in anna@example.com ben@example.com; do
  docker exec -e BASE_URL=https://<your-domain> $(docker compose ps -q sync) \
    npx tsx server/cli.ts reissue-invite --email "$email"
done
```

---

## 4. Change a user's role

```bash
# Lokal
npm run auth:set-role -- --email anna@example.com --role freelancer

# Auf dem Server
docker exec $(docker compose ps -q sync) \
  npx tsx server/cli.ts set-role --email anna@example.com --role freelancer
```

The new role applies at once, without a new login: the server reads role, name and room from the stored account on every request, not from the session token. A board connection that is already open keeps the old role until it reconnects (reload the page).

---

## 5. Remove a user

```bash
npm run auth:remove -- --email anna@example.com

# Auf dem Server
docker exec $(docker compose ps -q sync) \
  npx tsx server/cli.ts remove-user --email anna@example.com
```

From the next HTTP request on, and on every new board connection, the removed user gets 401 (the server looks the user up in `users.json` on every request). A board connection that is already open stays until it drops or the tab reloads.

---

## 6. End all sessions of a user

For example when a device was lost or a session cookie was read by someone else. The command raises the user's `sessionVersion`; all session and WebSocket tokens issued before stop working at once (HTTP 401, the board sync refuses new connections).

```bash
npm run auth:end-sessions -- --email anna@example.com

# Auf dem Server
docker exec $(docker compose ps -q sync) \
  npx tsx server/cli.ts end-sessions --email anna@example.com
```

Other users are not affected. The invite link stays valid; if it should stop working too, reissue it (§1) or remove the user (§5).

---

## 7. Changes fail with 403 „Anfrage von fremder Herkunft abgelehnt“

The server rejects POST, PATCH and DELETE, the board WebSocket (`/board-ws`) and `GET /auth/ws-token` when the browser's `Origin` header does not match the own origin (`server/origin.ts`). This protects against pages of other services, for example the practice company on port 8000 of the same IP, which could otherwise reset rooms with a trainer's cookie.

Signs: user management, reset or upload report 403; the board stays „offline“. The log has one line per case with the rejected origin:

```bash
docker compose logs sync 2>&1 | grep "fremder Herkunft"
```

Own origin is the scheme plus the `Host` header as they arrive at the sync server, plus `https://<BOARD_DOMAIN>` and `BASE_URL` if set in the sync container. Typical causes when legitimate calls are rejected:

- **HTTPS at a proxy, but no `X-Forwarded-Proto`:** the browser sends `https://…`, the sync server takes itself for `http://…`. In `nginx.conf` every `location` that leads to the sync server (`/auth/`, `/board/`, `/board-ws`) must pass `X-Forwarded-Proto` (here from the `map` variable `$weiter_proto`, which takes Caddy's value). Alternatively set `BASE_URL=https://<domain>` for the `sync` service in `docker-compose.yml`.
- **Board on a port other than 80/443:** `proxy_set_header Host $host;` drops the port. Use `$http_host` (as `nginx.conf` does) or set `BASE_URL` with the port.

Calls without `Origin` (curl, scripts, server to server) are not affected.

---

## 8. API keys for machines: lost, leaked, or the account left

API keys (`bw_<id>_<secret>`, header `Authorization: Bearer bw_…`) belong to a trainer account and are stored only as a hash in `<AUTH_DATA_DIR>/api-keys.json` (volume `auth-data`, next to `users.json`). A key cannot be shown again. **Lost key:** revoke it and create a new one. **Leaked key:** revoke it first.

- In the board: ☰ → „Einstellungen …“ → „Zugangsschlüssel für Agenten“ → „Widerrufen“ (takes effect with the next request), then „Neuen Schlüssel erstellen“.
- Without a browser:

```bash
# Auf dem Server
docker exec $(docker compose ps -q sync) npx tsx server/cli.ts key list
docker exec $(docker compose ps -q sync) npx tsx server/cli.ts key revoke --id <id>
docker exec $(docker compose ps -q sync) \
  npx tsx server/cli.ts key create --email trainer@example.com --name "Upload agent" --scopes read,content:write --days 90
```

`create` prints the key once. The upload client reads it from the environment variable `BOARDWALK_API_KEY`. The command line tool and the running server work on the same file; the server notices a changed file on its next request, so no restart is needed.

What ends keys and what does not:

- **Removing or demoting the creating account** voids all its keys at once (401). They stay listed as „Konto nicht mehr gültig“ for trainers and can be revoked there. Promoting the account back makes them valid again.
- **`end-sessions`, `reissue-invite` and rotating `AUTH_SECRET` do not end API keys** (a key is not a session and not signed with the secret). After a compromise, revoke the keys of that account as well.
- A key lives at most 365 days (default 90). An expired key is refused and stays listed until it is revoked.

Failed attempts are logged without the key as `API key refused` with a `reason` (`unknown-id`, `revoked`, `wrong-secret`, `expired`, `account-gone`, `account-not-trainer`, `malformed`) and counted per IP: after 10 failures in a minute the address gets 429 for the rest of the window, even with a valid key.

```bash
docker compose logs sync 2>&1 | grep "API key refused"
```

A key in a URL is rejected with 400 (`API key in the URL rejected`); keys are accepted only in the header.
