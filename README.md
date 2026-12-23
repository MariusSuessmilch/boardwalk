<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/boardwalk/logo-dark.svg">
    <img src="docs/boardwalk/logo.svg" alt="Boardwalk" width="300">
  </picture>
</p>

<p align="center">
  <strong>A free whiteboard for workshops. Your AI agent builds the board.</strong>
</p>

<p align="center">
  <a href="https://mariussuessmilch.github.io/boardwalk/guide/index.html">Guide with pictures</a> ·
  <a href="https://mariussuessmilch.github.io/boardwalk/guide/build.html#watch-how-it-goes">Film (35 seconds)</a> ·
  <a href="#start-with-one-prompt">Start</a> ·
  <a href="#for-developers">For developers</a>
</p>

<p align="center">
  <a href="https://mariussuessmilch.github.io/boardwalk/guide/index.html"><img src="public/guide/pictures/start.webp" alt="The first slide of a baking course on the board: a photo of a loaf, the title and the plan for two hours" width="72%"></a>
  <a href="https://mariussuessmilch.github.io/boardwalk/guide/invite.html"><img src="public/guide/pictures/start-phone.webp" alt="The same slide on a phone" width="22.5%"></a>
</p>

You describe your workshop to an AI agent such as Claude Code or Codex, and the agent builds the board: the slides, a quiz, exercises and notes for you as the trainer. You do not need to be a programmer.

Your group joins with a link. Everyone adds notes, drawings and files and answers the quiz at the same time, while you walk them from slide to slide.

Boardwalk is optimised for AI agents: it brings the instructions an agent needs and checks every slide the agent builds. In the browser it uses 5 to 10 times less memory than Miro ([how we measured](https://mariussuessmilch.github.io/boardwalk/guide/index.html#memory)).

## Start with one prompt

You need an AI agent that can work on your computer, for example [Claude Code](https://code.claude.com/docs/en/quickstart), and Google Chrome or Microsoft Edge. Create an empty folder, open your agent in it and paste this:

```text
Get Boardwalk from https://github.com/MariusSuessmilch/boardwalk into this folder,
install it and start it with the demo course. My name is [Anna]. If something is
missing on my computer, tell me what it is and install it with me. At the end give
me my own link and the link for my group.
```

You get two links. Yours opens the board as its trainer. The other one is for your group: each person opens it, types a name and is on the board, without an account. Devices in the same Wi-Fi can join, and [people elsewhere can join too](https://mariussuessmilch.github.io/boardwalk/guide/anywhere.html).

Then ask for your own board. The [first page of the guide](https://mariussuessmilch.github.io/boardwalk/guide/index.html) has a form that fills in this prompt for you:

```text
Build a board for my workshop with Boardwalk.

Topic: [baking sourdough bread at home]
Group: [12 beginners, two hours]
Afterwards everyone should be able to: [look after a starter and bake a first loaf alone]

Make about [8] slides. Include a quiz, an exercise where the group puts up sticky
notes, and short notes for me as the trainer. Ask me when you need facts that you
do not have. When you are done, start the board and give me two links: one for me
and one for my group.
```

## What you can ask for

The **[guide](https://mariussuessmilch.github.io/boardwalk/guide/index.html#contents)** shows every feature with a picture and a prompt that you can copy. While your board is running, you find the same guide in its menu ☰ under **Ideas and prompts**.

<table>
<tr>
<td width="33%" valign="top"><a href="https://mariussuessmilch.github.io/boardwalk/guide/quiz.html"><img src="public/guide/pictures/quiz.webp" alt="A quiz question on a slide with the number of votes for each answer"></a><br><a href="https://mariussuessmilch.github.io/boardwalk/guide/quiz.html"><b>A quiz</b></a><br>Everyone answers on their own device. You see the result.</td>
<td width="33%" valign="top"><a href="https://mariussuessmilch.github.io/boardwalk/guide/sticky-notes.html"><img src="public/guide/pictures/sticky-notes.webp" alt="A slide with three columns full of sticky notes"></a><br><a href="https://mariussuessmilch.github.io/boardwalk/guide/sticky-notes.html"><b>Sticky notes</b></a><br>An area where the group collects ideas.</td>
<td width="33%" valign="top"><a href="https://mariussuessmilch.github.io/boardwalk/guide/video.html"><img src="public/guide/pictures/video.webp" alt="A slide with a film and a play button"></a><br><a href="https://mariussuessmilch.github.io/boardwalk/guide/video.html"><b>A video</b></a><br>A film that plays on the slide.</td>
</tr>
<tr>
<td width="33%" valign="top"><a href="https://mariussuessmilch.github.io/boardwalk/guide/exercise.html"><img src="public/guide/pictures/exercise.webp" alt="A slide with an exercise to try out"></a><br><a href="https://mariussuessmilch.github.io/boardwalk/guide/exercise.html"><b>An exercise</b></a><br>Something to try out, for each person on their own screen.</td>
<td width="33%" valign="top"><a href="https://mariussuessmilch.github.io/boardwalk/guide/your-look.html"><img src="public/guide/pictures/your-look.webp" alt="The same slide in two different looks"></a><br><a href="https://mariussuessmilch.github.io/boardwalk/guide/your-look.html"><b>Your look</b></a><br>Your colours, your font and your logo on every slide.</td>
<td width="33%" valign="top"><a href="https://mariussuessmilch.github.io/boardwalk/guide/trainer-notes.html"><img src="public/guide/pictures/trainer-notes.webp" alt="The trainer guide next to a slide"></a><br><a href="https://mariussuessmilch.github.io/boardwalk/guide/trainer-notes.html"><b>Notes for you</b></a><br>What to say and what to ask, next to each slide.</td>
</tr>
</table>

## How the slides are checked

The agent gets [rules for good slides](docs/agents/good-slides.md): how to write a title, when a photo helps, how large a text has to be. Each time it builds the slides, Boardwalk measures them and gives the agent a list of what to correct:

- **Language:** too many words, empty phrases, leftover placeholders
- **Pictures:** blurry or stretched, or without a description
- **Design:** small or pale text, texts on top of each other, headings that are not in line

No program can judge whether a sentence says something. The rules therefore tell the agent to look at a picture of every slide, read every text and improve the two weakest slides before it hands over the board. You can [ask for this check again](https://mariussuessmilch.github.io/boardwalk/guide/check-slides.html) at any time.

<p align="center">
  <a href="https://mariussuessmilch.github.io/boardwalk/guide/check-slides.html"><img src="public/guide/pictures/check-slides.webp" alt="The same slide before and after the check" width="820"></a>
</p>

> [!NOTE]
> **Status, December 2026.** Boardwalk works and is used for real courses, but it is young. There is no hosted version: it runs on your computer or on your own server.

## Start it by hand

This is for people who prefer a terminal. You need [Node.js](https://nodejs.org/en/download) 22 or newer and [Git](https://git-scm.com/downloads).

```bash
git clone https://github.com/MariusSuessmilch/boardwalk
cd boardwalk
npm install
npm start -- --course demo --group "Team"
```

The command prints your link and the link of the group. `npm start -- --share` also lets people outside your network join, `--background` keeps the board running after the command has ended, `npm start -- --stop` stops it. Everything on the boards is saved in `server/data/`.

`--share` is made for a single workshop. It uses a free Cloudflare tunnel that is [meant for testing and has no uptime guarantee](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), and the board on your computer can be reached from the internet while it runs. Stop the board after the workshop. For a longer course, [put it on a server](#keep-it-online).

The demo course has 17 slides in two rows: “Tour” shows what the board can do, “Build with your agent” shows how a course is made.

## Keep it online

A board on your computer is available while the computer is on. For courses that last for weeks, put Boardwalk on a small Linux server with a domain name of your own:

```text
Read docs/self-hosting.md and set up Boardwalk on my server. The address of the
server is [203.0.113.10] and the domain name is [board.my-company.com]. Explain
every step before you do it, and ask me for everything else you need.
```

- The agent needs access to the server. Your hosting provider tells you how to log in.
- Your data stays on your server: accounts, boards, uploaded files. Let the agent set up a backup before the first real course.
- New and changed courses go to the running server without a restart, and nobody is disconnected. The agent uploads them with an access key that you create in the board under ☰ → **Settings …** → **Access keys for agents**.
- If you have several courses, a design of your own and settings for your server, keep them together in [a folder of your own](docs/content-folder.md), outside this project.

## Limits you should know

- Covering a slide hides it for the course of the workshop. It does not protect a secret: a participant with technical knowledge can read covered slides. Without the link of a group, nobody gets any slide.
- A phone is good for looking at slides and for answering a quiz. For working on the board, use a laptop or a tablet.
- The slides come from an agent. Check the facts on them before your workshop.

## Why slides are web pages

Other open boards have their own shape format and a fixed look. On Boardwalk a slide is a web page, written in HTML. That makes it easy to give a course your own design, and it is the reason agents work well with it: writing web pages is something every language model does fluently.

Because slides come from an agent, each one is checked before it reaches a participant: a slide may not run scripts on the board or load anything from other sites. An interactive exercise runs in a sealed frame without network access.

## Roadmap

**Planned, not built yet**

- An MCP server, so an agent can create boards, add a quiz and read results without this repository
- An installer with one command and ready-made container images, so that hosting needs no copy of the source
- A backup of the board data at a second location

**In progress**

- Translating the code to English

## For developers

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#E8EEFA", "primaryBorderColor": "#1D56C9", "primaryTextColor": "#1D1C1A", "lineColor": "#86827A"}}}%%
flowchart TB
  B[Browser] --> C[Caddy: HTTPS]
  C --> W[Web server: app and slides]
  W --> S[Sync server: API, WebSocket, accounts, files, quiz]
  S --> D[(Data volume)]
```

- **Client:** React and a canvas engine of its own on the DOM, under `src/board/`
- **Server:** Express and Hocuspocus (Yjs), under `server/`. Each board has two documents: one only staff can write (hidden slides, timer, quiz control) and one for everyone's work
- **Content:** slides, thumbnails and quiz files per course under `public/board-content/`, written by the import in `scripts/board-content/` from the sources in `content-quellen/<course>/`, or uploaded to a running server through the HTTP API (`npm run push`)
- **On one computer:** `npm start` runs everything in one process, `scripts/start.ts`
- **On a server:** three small containers behind Caddy with automatic HTTPS, started with Docker Compose
- **Checks:** unit tests (`npm test`) and browser test suites under `scripts/board-e2e/`

| Document                                                               | Content                                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [`docs/guide/`](docs/guide/README.md)                                  | The source of the guide: every feature with a picture and a prompt             |
| [`docs/agents/building-a-course.md`](docs/agents/building-a-course.md) | Guide for a coding agent that builds a course: files, elements, import, checks |
| [`docs/agents/good-slides.md`](docs/agents/good-slides.md)             | Rules for wording, pictures and design of slides, and how to review them       |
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

| Part                                                                                    | Licence                                                                                                  |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| The code of the board: client, server, import tools, tests                              | AGPL-3.0-only                                                                                            |
| The demo course (`content-quellen/demo/`, `public/board-content/demo/`)                 | AGPL-3.0-only, except what is listed below                                                               |
| The fonts Atkinson Hyperlegible Next, Work Sans and National Park (`public/fonts-ofl/`) | SIL Open Font License 1.1, see `OFL.txt` next to each                                                    |
| The Doom slide of the demo: engine and game data are not in this repository             | GPL-2 (engine) and the Freedoom licence (game data), see `content-quellen/demo/tour/09-doom/LICENSES.md` |

Planned, not there yet: the small tools for agents under the MIT licence, that is an MCP server and the upload command as a tool of its own. Today the upload command is part of this repository.
