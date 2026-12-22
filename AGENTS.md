# AI Agents Guidelines

## Project invariants

These rules apply to the Boardwalk codebase and must be respected in every commit, regardless of what else is being changed. If `AGENTS.local.md` exists (it comes from an installation's overlay), read it too: it adds the invariants of that installation.

To build a course for this board, read `docs/agents/building-a-course.md` first; it has the file layout, the import loop, the checklist and how to show the course with `npm start`. For good wording, pictures and design, and to check or improve slides that exist, read `docs/agents/good-slides.md`. What a person without technical knowledge can ask for, with the words they use, is in the picture guide `docs/guide/`.

### No tldraw

The board is its own engine (`src/board/`, `server/board/`). No import from `tldraw` or `@tldraw/*`, and no new dependency on it (`src/main.test.tsx` checks `src/`).

### Board content is generated

`public/board-content/<modul>/` (manifest + slide HTML) and `server/board-content/<modul>/leitfaden.json` (trainer guide; only for courses that have one) are produced and committed exclusively by `scripts/board-content/import.ts` (`--modul <modul>`, with `--quelle <folder>` for a source outside this repository). The trainer guide is only for trainers and freelancers (`GET /board/leitfaden/:modul`): never put it under `public/` (nginx serves everything there to every signed-in person, participants included), never import it into the client bundle. The one exception is a course whose `board.json` declares its guide public (`"leitfadenOeffentlich": true`, today only the demo): the import then writes `public/board-content/<modul>/leitfaden-oeffentlich.json`, names it in the manifest (`leitfaden`) and writes no file under `server/`; every role on a board of that course may read it. Nothing else of the guide goes under `public/`. Never edit generated content by hand: change the source of the course and import again. The fidelity check of the import (≤ 0.5 % per slide) must be green. The only exception is board-local extra slides (test and example slides, not part of the course materials): they live in `content-lokal/<modul>/<name>/` (`folie.html` + `lokal.json`) and reach the manifest through the same import, without a source via `import.ts --nur-lokal`.

When the source of a trainer guide changes, `leitfaden.json` must be imported again and committed in the same step; it keeps a checksum over the extracted content for each chapter. To check:

```bash
./node_modules/.bin/tsx scripts/board-content/import.ts --modul <modul> --nur-leitfaden --pruefen
```

Exit code 1 means: the source has changed; import again without `--pruefen` and commit.

### Reserved rooms and guests

The rooms `vorlage` (the template, one board per module) and `k-…` (course boards, one per group) belong to no user: `server/board/module.ts` (`istReservierterRaum`) and `nutzerFehler` in `server/auth.ts` reject them as `courseId`, and reset and archive cleanup leave them out. Email addresses of the form `gast/…` are reserved for guests of the group link; they never appear in `users.json` and never leave the server (they are not displayed). Whoever changes access rules for boards changes them only in `raumRecht` and `authorizeBoardAccess` (`server/board/auth.ts`); board sync and assets share this check.
