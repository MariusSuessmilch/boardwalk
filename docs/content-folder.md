# Your content folder

Your content folder holds everything that is yours: your courses, your theme and your settings. It lives outside the Boardwalk repository, usually in a private repository of your own. Boardwalk copies it over a clone of the engine when you ask, and removes it again when you ask. Nobody has to commit a course into a clone of the engine.

You do not need to know Git well to use it. Your coding agent can do every step below. Tell it: "Read `docs/content-folder.md` and set up my content folder."

## Two ways to bring courses onto a board

| Way                  | Use it when                                                                              | Described in                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Upload to the server | The board already runs and you want a new or changed course live without a rebuild.      | [`agents/building-a-course.md`](agents/building-a-course.md), "Put it on a running server" |
| Your content folder  | You also have a theme, settings or a course index of your own, or you deploy by cloning. | This page                                                                                  |

Both ways work side by side. A content folder is the better home for things an upload cannot carry: the theme, the settings file and the course index. It is also the way to keep every course of an installation in one place, in your own repository, with a history.

## What the folder looks like

The folder mirrors the repository. A file at `<folder>/<path>` ends up at `<path>` in the engine clone. A small example:

```text
boardwalk-content/
  content-quellen/
    intro-to-sql/              the sources of a course (see the course guide)
  public/
    theme/
      theme.css                your colours and fonts
    board-content/
      courses.json             the course index: your courses, and the demo if you want it
      intro-to-sql/            the built course, written by the import
  server/
    board-content/
      courses.json             the same index for the server
      intro-to-sql/            the trainer guide of the course
  docker-compose.override.yml  your settings (domain name, time zone, name pattern)
  .gitignore                   your own, for your own repository
```

Everything is optional. A folder with only `public/theme/theme.css` is fine.

Notes:

- Only files are copied. Empty folders are not.
- The course index `courses.json` in the engine lists the demo. The copy in your folder replaces it, so list every course you want on the board there, the demo too if you want to keep it. The import writes the index when it builds a course.
- Your agent builds a course in the engine clone (`content-quellen/<id>/` is read, `public/board-content/<id>/` and `server/board-content/<id>/` are written, see [`agents/building-a-course.md`](agents/building-a-course.md)). Then it copies those generated folders and the two `courses.json` files into your content folder and commits them there.
- Do not put a file named `CLAUDE.md` in the folder. It would replace the engine's own. Use `CLAUDE.local.md` and `AGENTS.local.md` for notes of your own.

## Colours in your theme

Without a theme the board uses the colours, corner radii and shadows of the Boardwalk design system. `public/theme/theme.css` can override each of them: set the custom properties `--board-*` and `--ui-*` on `.board-root`. The defaults are at the top of `src/board/react/board.css` and `src/board/react/chrome/chrome.css`.

Earlier versions of Boardwalk had a teal and pink look. To get it back, put these lines into your `theme.css`:

```css
.board-root {
	--board-dark: #212121;
	--board-teal: #87cdcb;
	--board-pink: #db73a6;
	--board-light: #fafafa;
	--board-canvas: #f4f4f4;
	--ui-brand: #212121;
	--ui-brand-hover: #3a3a3a;
	--ui-radius: 8px;
	--ui-radius-l: 12px;
	--ui-shadow: 0 1px 2px rgba(0, 0, 0, 0.08), 0 4px 14px rgba(0, 0, 0, 0.12);
	--ui-shadow-high: 0 2px 6px rgba(0, 0, 0, 0.1), 0 12px 36px rgba(0, 0, 0, 0.18);
	--ui-text: #212121;
	--ui-muted: #6f6f6f;
	--ui-line: rgba(33, 33, 33, 0.1);
	--ui-line-strong: #6f6f6f;
	--ui-hover: #e9e9e9;
	--ui-live: #db73a6;
	--ui-on-live: #212121;
	--ui-live-text: #b0457b;
	--ui-selected-bg: #bfe4e2;
	--ui-selected-fg: #0f6a67;
	--ui-accent-text: #0f6a67;
	--ui-focus: #212121;
	--ui-success: #1f7a45;
	--ui-warning: #e8a33d;
	--ui-danger: #c0392b;
	--ui-disabled: #a8a8a8;
}
```

Some details stay as they are now: the quiz shows correct answers in green and wrong ones in red, buttons have less rounded corners, buttons that were teal become dark, and the print view keeps the new colours.

## Keep it in your own private repository

Make a folder anywhere, for example next to the engine clone, and make it a Git repository:

```bash
mkdir ~/boardwalk-content
cd ~/boardwalk-content
git init
```

Create a private repository at your Git host, add it as `origin`, and push as usual. The engine clone never sees this repository. Only the files in the working folder are copied.

What belongs in it: courses, theme, fonts you may share with your users, settings that are not secret (domain, time zone), notes for your agent.

What never belongs in it, even in a private repository:

- `.env` files, passwords, the `AUTH_SECRET`, API keys, invite links and group links.
- Data of participants, backups of the server, exported boards.
- Fonts or images whose licence does not allow you to store copies.

Secrets stay on the server, in the environment of the server, and not in any repository.

## Apply it and remove it

In the engine clone:

```bash
npm run overlay -- --from ~/boardwalk-content
```

This copies the folder over the clone. It prints every path and a count at the end. You can set the folder once for the shell instead:

```bash
export BOARDWALK_CONTENT_FOLDER=~/boardwalk-content
npm run overlay
```

If both are given, `--from` wins. If neither is given, Boardwalk uses a folder `overlay/` inside the clone when it exists. If there is no such folder either, the command says so and does nothing.

Paths with spaces work. Put quotes around the path.

To take your content off the clone again:

```bash
npm run overlay:clean
```

This needs no argument. The clone remembers the folder and the files in `.overlay-manifest`. Clean removes exactly the files that were copied and puts back every file that was replaced, such as the course index. Afterwards `git status` shows nothing.

Rules the command follows:

- It only copies files. It never deletes anything that did not come from your folder.
- A file of the engine that your folder replaces is saved first, in `.overlay-replaced/`, and put back by `overlay:clean`.
- If you apply again with a changed folder, files that are gone from the folder are removed from the clone, and a replaced file whose copy is gone from the folder gets its original back. The clone follows the folder.
- Copied files that no `.gitignore` rule of the engine covers (the id of your course is unknown to the engine) are listed in `.git/info/exclude` between two marker lines. So `git status` stays quiet and nothing of yours is committed into the engine by accident. Clean removes the block. This file is shared by all clones that were made from the same repository on your machine, and it only holds the paths of your content.
- A file that replaces a tracked file of the engine, such as the course index, shows as modified in `git status` until you run clean. Do not commit it.

To check your content with its tests, put test files under `tests/` in the folder and run:

```bash
npm run test:overlay -- --from ~/boardwalk-content
```

It applies the folder, runs the tests that came from it, and cleans up. Without a content folder it says so and exits normally.

## Updating the engine

The folder is separate, so an update of the engine does not touch your files. Do it in this order:

```bash
npm run overlay:clean
git pull
npm run overlay
```

Clean first, because your folder replaces the course index and a pull would otherwise meet a modified file. If the engine changed its demo index, compare it with your copy in the folder and add the new lines.

## Deploying with it

A deploy uses the same two steps on the server. Clone both repositories, apply, build:

```bash
git clone <engine repository> boardwalk
git clone <your private content repository> boardwalk-content
cd boardwalk
npm run overlay -- --from ../boardwalk-content
docker compose up -d --build
```

The theme, the course files and `docker-compose.override.yml` are in place before the images are built, so they are part of the build. On the server the command needs Node 22.6 or newer. Without `npm install` it also runs as `node --experimental-strip-types scripts/apply-overlay.ts --from ../boardwalk-content`. To update the server later: `git pull` in both folders, then `npm run overlay:clean`, `npm run overlay`, and `docker compose up -d --build`. Details of the server are in [`self-hosting.md`](self-hosting.md) and [`board-deploy.md`](board-deploy.md).

If you only change a course, the upload (`npm run push`) is faster: it needs no rebuild and nobody is disconnected. Keep the course in your content folder too, so that a new server can be set up from it.
