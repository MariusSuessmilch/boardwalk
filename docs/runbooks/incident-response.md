# Incident Response

Solo operation: the operator is the contact person and first responder. Adapt this page when more people are involved.

## Severity levels

| Severity | Description                                                                        | Response time |
| -------- | ---------------------------------------------------------------------------------- | ------------- |
| **SEV1** | Board completely unreachable (HTTP 5xx / no sync)                                  | immediately   |
| **SEV2** | Part of the function broken (auth broken, board sync drops, timer/following stuck) | within 1 h    |
| **SEV3** | Cosmetic problem, slow performance, a single user has problems                     | next workday  |

## Communication

<!-- TODO: Kanal festlegen (z. B. Signal-Gruppe mit Co-Trainern, E-Mail, Slack) -->

- Write your own note in the incident log: `docs/incidents/<datum>.md`

## Escalation

None, solo operation. For a hardware problem that cannot be solved: the support of the hosting provider.

---

## First steps (general)

### 0. If the user sent a request ID, grep for it first

Every server response carries the header `X-Request-ID` (see `docs/observability.md`).
If the bug report contains the ID (DevTools → Network → Response Headers), you
save 90 % of the timestamp triage:

```bash
ssh <server> 'cd /opt/boardwalk && docker compose logs sync 2>&1 | grep <request-id>'
```

You get all log lines for exactly this one request (including the WebSocket
connection, if the request was an upgrade to `/board-ws`: same ID, `channel: "board"`).

### 1. Check the container status

```bash
ssh <server>
cd /opt/boardwalk
docker compose ps
```

### 2. Check the logs

```bash
docker compose logs sync --tail=100
docker compose logs web  --tail=50
docker compose logs caddy --tail=50
```

### 3. Check the sync health and the public address

```bash
curl -s http://localhost:3002/
curl -sI https://<your-domain>/ | head -1   # 200; über http gibt es nur die Weiterleitung (302)
```

If the start page does not load over https but `sync` answers: look at `docker compose logs caddy --tail=50` (certificate, port 443) and `docker compose ps` for the three services `caddy`, `web`, `sync`.

### 4. Try a restart (SEV1/2)

```bash
docker compose restart sync
# oder komplett (alle drei Dienste):
docker compose up -d --force-recreate
```

### 5. Roll back if the restart does not help

→ See `docs/runbooks/rollback.md`

---

## Common causes

| Symptom                                                           | Likely cause                                                                                                                   | Action                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `sync` crashes in a loop                                          | Error in the code deploy                                                                                                       | Code rollback                                                                |
| All users logged out                                              | `AUTH_SECRET` changed or container recreated without the volume                                                                | Check `.env`, rotate the secret if needed                                    |
| Board empty                                                       | a manual reset (new generation) or data loss; template and course boards are never reset; boards are never reset automatically | `docs/runbooks/board-reset.md`: restore the archive, otherwise data rollback |
| Browser warns about the certificate, or the address does not load | Caddy cannot obtain or renew the certificate (port 443 closed, rate limit of the authority)                     | `docker compose logs caddy`, `docs/board-deploy.md` section "HTTPS"          |
| Fonts missing                                                     | The theme's font files (for example `public/fonts-schulung/`) are not in the container                                         | Check the deploy log, are the fonts there? Without a theme the board uses Atkinson. |

---

## One-off: delete old logs that contain invite tokens

Until the change „logs without tokens and e-mail addresses“, the sync server (line `request completed`, field `url`) and nginx wrote every request with its query string to the log, including `/auth/invite?token=…`, e-mail addresses from `/auth/users/<email>` and group link tokens in `/g/<token>` paths. Since then the logs contain only paths without query, `/auth/users/:email`, `/auth/gruppe/:token` and `/g/:token`, and Docker logs are limited to 5 × 10 MB per container. Logs from before can still contain tokens.

The logs sit in the containers' JSON files (`docker inspect --format '{{.LogPath}}' <container>`). Docker deletes them with the container. The first deploy with this change (`docker compose up -d --force-recreate`) recreates the containers and thereby clears the logs of the running ones. Check once on the VM afterwards:

```bash
cd /opt/boardwalk
docker info --format '{{.LoggingDriver}}'                    # json-file: logs live with the container
docker ps -a --filter status=exited                           # old, stopped containers with their own logs?
docker compose logs caddy sync web 2>&1 | grep -c 'token='    # must be 0
docker compose logs caddy sync web 2>&1 | grep -c '/g/[A-Za-z0-9_-]\{10,\}'   # group link tokens; must be 0
```

Remove stopped old containers with `docker rm <id>`. To empty a log without recreating the container: `truncate -s 0 "$(docker inspect --format '{{.LogPath}}' <container>)"`, for each of the three containers (`caddy`, `sync`, `web`).

Copies outside the VM must go as well: exported log lines, notes under `docs/incidents/`, and the logs of failed deploys in GitHub Actions (the deploy job then prints `docker compose logs --tail=50`; delete them in the run via „…“ → „Delete all logs“). Invite links that left the VM this way count as exposed: reissue them for the affected users (see `auth-recovery.md`). Group links that left the VM this way: renew them (`auth-recovery.md` §1a).
