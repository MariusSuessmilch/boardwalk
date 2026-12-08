<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/boardwalk/logo-dark.svg">
    <img src="docs/boardwalk/logo.svg" alt="Boardwalk" width="300">
  </picture>
</p>

<p align="center">
  <strong>Walk your group through a workshop.</strong><br>
  A self-hosted, real-time whiteboard for guided courses, built so an AI agent can set it up.
</p>

---

Boardwalk is a whiteboard for guided courses. A course is a path of slides on an infinite canvas, one row per day. A trainer walks the group along it, and participants add notes, drawings and files and answer quizzes, all in real time.

You do not need to be a programmer to use it. You describe your course to a coding agent such as Claude Code or Codex, and the agent writes the slides, starts the board and puts it on a server. This page tells you what to say to your agent. The agent finds the technical details in the guides of this repository.

> [!NOTE]
> **Status, November 2026.** Boardwalk works and is used for real courses, but it is young. There is no hosted demo: you try it on your own computer and run it on your own server. The interface texts are German today, an English interface is planned. What is planned and not built yet is listed under [Roadmap](#roadmap).

## What you need

- **A coding agent.** The examples below use [Claude Code](https://claude.com/product/claude-code). Codex and similar agents work the same way.
- **[Node.js](https://nodejs.org/en/download) 22 or newer and [Git](https://git-scm.com/downloads)** on your computer. If you are not sure whether you have them, ask your agent to check. It tells you what is missing and how to install it.
- **Google Chrome or Microsoft Edge**, once you build your own course. The agent uses the browser to check that every slide looks as intended.

No account is needed and nothing is sent to a service of ours. Boardwalk runs where you start it.

## Start the demo with Claude Code

1. Install Claude Code as described in its [quickstart](https://code.claude.com/docs/en/quickstart) and sign in.
2. Create an empty folder for the project and open Claude Code in it.
3. Tell it:

   > Clone `<address of this repository>` into this folder, install it and start the demo. Then give me the address to open in my browser.

4. Open the address the agent gives you. It looks like `http://localhost:5173/?dev=1&modul=demo`.

Claude Code asks before it runs a command. For this step it downloads the project, installs its parts and starts a small local server. Other agents take the same sentence.

<details>
<summary>The same by hand, in a terminal</summary>

```bash
git clone <address-of-this-repository> boardwalk
cd boardwalk && npm install
npm run dev
```

Then open <http://localhost:5173/?dev=1&modul=demo>. Stop the server with Ctrl+C. If port 5173 is taken, start with `npm run dev -- --port 5180` and use that port in the address.

</details>

### What you see

The demo course has 17 slides in two rows: „Tour“ shows what the board can do, „Build with your agent“ shows how a course is made. Click a slide, or use the arrow keys, to walk along. On the left are the tools: notes, text, shapes, pen, arrows, eraser and emoji. One slide runs a quiz, one has a copy button and a file to download, one runs a small interactive exercise. The button „Leitfaden“ (trainer guide) at the top right opens the trainer notes for each slide.

This is a preview for one person. Nothing you do is saved, and nobody else can join. One slide, „Does it run Doom?“, needs game files that are not part of this repository, so it shows a note instead of the game.

## Try it with a group

A board that several people share needs accounts. Tell your agent:

> Start Boardwalk with accounts on this computer and create a trainer account for me. My name is … and my e-mail address is …

The agent gives you an invite link. It signs you in, without a password, and works for 14 days. Then:

1. Open the invite link. You land on the board, and the panel „Kurs-Boards“ (course boards) opens. Every course has a „Vorlage“ (template) that only trainers can change.
2. Click „Neues Kurs-Board“ (new course board), choose the course „Boardwalk demo“, enter a group number and click „Kurs-Board anlegen“ (create course board). The group gets a board of its own with the slides as they are now.
3. Copy the group link with „Link kopieren“ (copy link).
4. Open the group link in a private window or another browser, enter a name and click „Beitreten“ (join). This person is a participant and needs no account. Both windows now work on the same board in real time.

On your computer only you can reach the board. For a real group, put it on a server, see [Put it online](#put-it-online).

## Build your own course

A course is a folder of slides plus one small settings file. You do not write it yourself. Tell your agent:

> Read `docs/agents/building-a-course.md` and build a course about _your topic_ for _your group_, over three days. Show me the result in the browser when you are done.

Then look at the slides and say what to change, in plain words: „Slide 4 is too full“, „add a quiz after the second exercise“, „use our colours“. The agent changes the slides and shows you the result again.

What you can ask for on a slide:

- any layout, in your own design and colours
- a quiz, steered by the trainer
- a text with a copy button, for example a prompt that participants paste somewhere else
- a file to download
- a small interactive exercise
- notes for the trainer, shown next to the slide

Before you use a course, ask the agent to go through the checklist at the end of its guide.

## Put it online

For a group you need a small Linux server that you rent from a hosting provider, and a domain name that points to it. Then tell your agent:

> Read `docs/self-hosting.md` and set up Boardwalk on my server. The address of the server is … and the domain name is … Ask me for everything else you need.

The agent installs Boardwalk on the server, gets the HTTPS certificate and creates your trainer account. You get an invite link for yourself and create a course board with a group link, as in [Try it with a group](#try-it-with-a-group).

Good to know before you start:

- The agent needs access to the server. Your hosting provider tells you how to log in. Let the agent explain each step it wants to take.
- Your data stays on your server: accounts, boards, uploaded files. The guide describes backups. Set one up before the first real course.
- Updates work the same way: „Update Boardwalk on my server as described in `docs/self-hosting.md`.“

### Change a course while the board is running

A new or changed course does not need a new installation. In the board, open the ☰ menu, „Einstellungen …“ (settings), „Zugangsschlüssel für Agenten“ (access keys for agents) and create a key with the rights „Kurse lesen“ (read courses) and „Inhalte schreiben“ (write content). The key is shown once. Then tell your agent:

> Upload the course _name_ to `https://<your domain>` and activate it. I will give you the access key when you ask for it.

The server checks every slide before it accepts it. Nobody is disconnected. In the settings, section „Kurse“ (courses), you see every uploaded version and can go back to an earlier one. You can withdraw the key in the same place at any time.

If you have several courses, a design of your own and settings for your server, keep them together in a folder of your own, outside this project. Your agent finds this in [`docs/content-folder.md`](docs/content-folder.md).

## What works today

**The board**

- Infinite canvas with one row of slides per course day, slide navigation and a slide list
- Sticky notes, note pads, text, shapes, pen, arrows, eraser, emoji, and a laser pointer for trainers
- Everyone works at the same time and sees the others' cursors
- Snapping, undo and redo, zoom to fit, keyboard shortcuts, large buttons on tablets

**Running a course**

- Three roles: trainer, freelancer, participant
- One template per course, and a permanent board per group created from it. The slides of a group board stay as they were when it was created, so later changes to the course do not disturb a running group
- Group link: participants join without an account, with a name of their choice. A trainer can renew the link, which locks out everyone who joined with the old one
- Trainers hide slides until the right moment, run a shared timer, and read a trainer guide next to each slide
- Invite links instead of passwords. Anyone who opens the board at least once in 30 days stays signed in
- Print view per course day, for saving a board as PDF from the browser
- Trainers can correct the text of a slide directly on the board. This is a beta feature, off by default, switched on in the settings

**On the slides and the board**

- **Quiz.** One question at a time, four answers, steered by the trainer. Participants see the anonymous distribution and their own result, names stay with the trainer
- **Files.** Drag and drop images, PDFs, videos, text, code and office files onto the board. Everyone can download them; PDFs and videos open in place
- **Copy buttons, downloads, interactive exercises and explainer videos** on slides

**Limits you should know**

- Hiding a slide is a cover for the course flow, not protection of secrets. A signed-in participant with technical knowledge can read hidden slides. Do not put solutions on the board that nobody may see in advance. Without signing in, nobody gets any slide
- The interface is German today
- There is no hosted version. You run it yourself

## Why slides are web pages

Other open boards have their own shape format and a fixed look. On Boardwalk a slide is a web page, written in HTML. That makes it easy to give a course your own design, and it is the reason agents work well with it: writing web pages is something every language model does fluently.

Because slides come from an agent, each one is checked before it reaches a participant: a slide may not run scripts on the board or load anything from other sites. An interactive exercise runs in a sealed frame without network access.

## Roadmap

**Planned, not built yet**

- An MCP server, so an agent can create boards, add a quiz and read results without this repository
- An English interface next to the German one, with English as the default
- The Boardwalk look in the app itself (the design system exists, the app does not use it yet)
- An installer with one command and ready-made container images, so that hosting needs no copy of the source
- A backup of the board data at a second location ([#98](../../issues/98))

**In progress**

- Translating the code to English

## For developers

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#E8EEFA", "primaryBorderColor": "#1D56C9", "primaryTextColor": "#1D1C1A", "lineColor": "#86827A", "edgeLabelBackground": "#F7F6F4", "fontFamily": "system-ui, sans-serif"}}}%%
flowchart LR
  B[Browser] -- HTTPS --> C[Caddy]
  C --> W[Web server<br>static app and slides]
  W -- "API and WebSocket" --> S[Sync server<br>auth, real-time documents,<br>files, quiz]
  S --> D[(Data volume)]
```

- **Client:** React and an own canvas engine on the DOM, under `src/board/`
- **Server:** Express and Hocuspocus (Yjs), under `server/`. Each board has two documents: one only staff can write (hidden slides, timer, quiz control) and one for everyone's work
- **Content:** slides, thumbnails and quiz files per course under `public/board-content/`, written by the import in `scripts/board-content/` from the sources in `content-quellen/<course>/`, or uploaded to a running server through the HTTP API (`npm run push`)
- **Operation:** three small containers behind Caddy with automatic HTTPS, started with Docker Compose
- **Checks:** unit tests (`npm test`) and browser test suites under `scripts/board-e2e/`

| Document                                                               | Content                                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [`docs/agents/building-a-course.md`](docs/agents/building-a-course.md) | Guide for a coding agent that builds a course: files, elements, import, checks |
| [`docs/self-hosting.md`](docs/self-hosting.md)                         | Running Boardwalk on your own server: settings, HTTPS, updates, backup         |
| [`docs/content-folder.md`](docs/content-folder.md)                     | Your content folder: courses, theme and settings outside this repository       |
| [`docs/components/quiz.md`](docs/components/quiz.md)                   | Adding a quiz to a slide                                                       |
| [`docs/board-deploy.md`](docs/board-deploy.md)                         | All settings of an installation, the deploy checklist                          |
| [`docs/runbooks/`](docs/runbooks/)                                     | What to do when something breaks: rollback, lost links, course boards          |
| [`docs/board-protocol.md`](docs/board-protocol.md)                     | Sync protocol, documents, limits                                               |
| [`docs/api.openapi.json`](docs/api.openapi.json)                       | The HTTP API as an OpenAPI description                                         |
| [`CLAUDE.md`](CLAUDE.md), [`AGENTS.md`](AGENTS.md)                     | Architecture, rules and commands for coding agents and developers              |

## Licence

Copyright © 2026 Marius Süßmilch.

Boardwalk is free software under the **GNU Affero General Public License, version 3** (AGPL-3.0-only), see [`LICENSE`](LICENSE). In short: you may use, change and host it, also commercially. If you change it and let other people use your version over a network, you have to offer them the source of your version under the same licence.

What is under which licence:

| Part                                                                        | Licence                                                                                                  |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| The code of the board: client, server, import tools, tests                  | AGPL-3.0-only                                                                                            |
| The demo course (`content-quellen/demo/`, `public/board-content/demo/`)     | AGPL-3.0-only, except what is listed below                                                               |
| The font Atkinson Hyperlegible Next (`public/fonts-ofl/`)                   | SIL Open Font License 1.1, see `OFL.txt` there                                                           |
| The Doom slide of the demo: engine and game data are not in this repository | GPL-2 (engine) and the Freedoom licence (game data), see `content-quellen/demo/tour/09-doom/LICENSES.md` |

Planned, not there yet: the small tools for agents under the MIT licence, that is an MCP server and the upload command as a tool of its own. Today the upload command is part of this repository.
