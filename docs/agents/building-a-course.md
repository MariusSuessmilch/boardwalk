# Building a course with a coding agent

This guide is for a coding agent (Claude Code, Codex or similar) that works in a clone of this repository and builds a course for a person who is not a programmer. The person says what the course is about. You write the slides, turn them into a board, look at the result and report back.

Everything here was checked against the code and by building a small course from this text alone. Commands are meant to be run from the root of the clone.

## What you need on the machine

- **Node.js 22 or newer**, and `npm install` run once in the clone. Newer npm versions warn that some packages have install scripts that are not approved (esbuild, fsevents). The board and the import work without them, so you can ignore the warning.
- **Git, with at least one commit in the clone.** The import records the commit it read the source from and stops without one. A real clone has commits. If the folder was made with `git init`, make a first commit.
- **A browser that the import can start.** The import renders every slide in a headless browser to check that the board shows what you wrote. It tries the browser that Playwright downloads, then Google Chrome, then Microsoft Edge. Most computers have Chrome or Edge, so usually nothing is needed. If none is found the import stops with this message: `No browser found for rendering slides. Install Google Chrome or Microsoft Edge, or let Playwright download its own browser with: ./node_modules/.bin/playwright install chromium`. Do one of the two.
- No network is needed while you build. No account, no Python.

## What a course is

A course is a folder `content-quellen/<id>/` (the folder name is German and means "content sources"). The id is lowercase letters, digits and single hyphens, for example `intro-to-sql`. The ids `assets`, `backups`, `quarantine` and `snapshots` are taken.

```text
content-quellen/<id>/
  board.json            the settings and the list of slides
  schriften.css         @font-face rules for the fonts (copied from the demo)
  theme/                the look: colours, type, slide styles (copied from the demo)
  <group>/              one folder per group of slides, for example a course day
    01-welcome/
      folie.html        the slide
      leitfaden.md      the notes for the trainer
      <other files>     images, a download, a quiz file, an interactive page
    02-.../
```

A group is one row of slides on the board, for example one course day. `folie` means "slide" and `leitfaden` means "trainer guide". These file names are fixed.

The import reads this folder and writes the finished course, called the pack, to `public/board-content/<id>/` and the trainer guide to `server/board-content/<id>/`. It also updates the course index `courses.json` in both folders. Never edit the generated files by hand.

## board.json

`board.json` sits in the course folder. All fields:

| Field                  | Meaning                                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `board`                | An internal name, free text, for example the id.                                                                                        |
| `abgeglichen_am`       | A date, free text. The import requires the field.                                                                                       |
| `name`                 | The course name shown in the menus. Required.                                                                                           |
| `order`                | A number. Courses are listed by it, lowest first. Required.                                                                             |
| `guide`                | `staff` (only trainers read the trainer guide), `public` (everyone reads it) or `none` (no trainer guide). Required.                    |
| `leitfadenOeffentlich` | Add `true` when `guide` is `public`.                                                                                                    |
| `gruppen`              | The group names in course order, for example `["day1", "day2"]`. Required.                                                              |
| `gruppenNamen`         | Optional. Display names, for example `{ "day1": "Day 1" }`. Without it the board derives names like "Tag 1" from names such as `tag01`. |
| `schriften`            | Optional. The file name of the font stylesheet, normally `schriften.css`.                                                               |
| `default`              | Optional. `true` makes this the course that people without a course open. Without it, the first by `order`.                             |
| `frames`               | The list of slides, see below.                                                                                                          |
| `wege`                 | Optional. Two alternative paths through a few slides, see "Paths".                                                                      |

Each entry of `frames`:

| Field            | Meaning                                                                          |
| ---------------- | -------------------------------------------------------------------------------- |
| `frame`          | A unique id of the slide, for example `intro-01-welcome`.                        |
| `titel`          | The title shown in the slide list and the navigation.                            |
| `gruppe`         | One of the names in `gruppen`.                                                   |
| `folie`          | The slide folder relative to the course folder, for example `day1/01-welcome`.   |
| `x`, `y`         | The position of the slide on the canvas.                                         |
| `breite`, `höhe` | The size on the canvas. Use `4267` and `2400` for a slide of 1600 by 900 pixels. |
| `leitfaden`      | Optional. `false` means this slide has no trainer notes.                         |

The names `höhe` and `breite` keep their umlaut and must be spelled exactly so.

Layout that works: slides of one group go left to right with `x` growing by `4567`, starting at `0`. The next group starts `4600` further down in `y`. Slides are shown in the order of the number at the start of the folder name (`01-`, `02-`), not by position. Keep rows from overlapping.

A complete `board.json` for three slides:

```json
{
	"board": "mini",
	"abgeglichen_am": "2026-11-22",
	"name": "Mini course",
	"order": 10,
	"guide": "staff",
	"gruppen": ["start"],
	"gruppenNamen": { "start": "Start" },
	"schriften": "schriften.css",
	"frames": [
		{
			"frame": "mini-01-hello",
			"titel": "Hello, group",
			"x": 0,
			"y": 0,
			"breite": 4267,
			"höhe": 2400,
			"gruppe": "start",
			"folie": "start/01-hello"
		},
		{
			"frame": "mini-02-copy",
			"titel": "Copy and download",
			"x": 4567,
			"y": 0,
			"breite": 4267,
			"höhe": 2400,
			"gruppe": "start",
			"folie": "start/02-copy"
		},
		{
			"frame": "mini-03-quiz",
			"titel": "Quick quiz",
			"x": 9134,
			"y": 0,
			"breite": 4267,
			"höhe": 2400,
			"gruppe": "start",
			"folie": "start/03-quiz"
		}
	]
}
```

## Start a new course

Copy the look and the fonts from the demo, which ships with the repository:

```bash
mkdir -p content-quellen/mini/start/01-hello
cp -r content-quellen/demo/theme content-quellen/demo/schriften.css content-quellen/mini/
```

Then write `board.json` and the slides. Every path below is relative to the course folder.

## What a slide is

A slide is one HTML file, `folie.html`, with a fixed size. The board shows it as an image-like page on the canvas. These rules are enforced:

1. **Size.** The head has `<meta name="folie-mass" content="1600x900">`. Use `1600x900` (16:9). Without this meta the import assumes 1200x900, renders the slide at that size, and the check still passes **without any message**, so never leave it out.
2. **Style.** Link the stylesheets with relative paths: the fonts, the theme and, if you have one, your own. Embedded `<style>` is fine too. External addresses (`https://…`) are an error.
3. **No margin.** Put `body { margin: 0; }` into a `<style>` of the slide. The browser adds a margin of 8 pixels that the board does not, and the fidelity check then fails with about 3 percent.
4. **Files.** Images and other files are referenced relative to the slide folder and must lie inside the course folder. A missing file or a file outside the course folder is an error. Raster images are shrunk automatically. SVG is fine.
5. **Allowed content.** Text, images, SVG, tables, lists, buttons (`type="button"`) and links to `http`, `https` or `mailto` addresses. Not allowed: `script`, `iframe`, `object`, `embed`, `form`, `input`, `textarea`, `select`, `link` and `meta` in the body, `@import`, and `@font-face` in a slide. No JavaScript runs on a slide. Anything that needs scripting is an interactive area, see below.
6. **Limits.** At most 512 KB of HTML per slide, at most 20,000 elements, at most 64 attributes on one element, and the check reports at most 100 findings per file (then `too-many-findings`).
7. **Stay inside the slide.** A slide cannot style the box it is shown in or leave it. `position: fixed` and `position: sticky` are errors (use `position: absolute` inside a `position: relative` wrapper). `:host`, `:host(…)`, `:host-context(…)`, `::part(…)` and `::slotted(…)` are errors. `:root` may set custom properties only (`--name: value`): the board turns `:root` into `:host`, so a `:root { overflow: … }` rule is an error too. The board clips every slide to its frame anyway, so anything that sticks out is cut off and takes no clicks.
8. **Links.** A link to the internet opens in a new tab: write `target="_blank"` and `rel="noopener noreferrer"` (the board adds them if you forget, and never lets a link replace the board page). No user name in the address (`https://user:pass@host/`), no other `target` value, and `download` only on a link to a document of the course (`docs/…`).
9. **Language.** Write the slides in the language of the course. The board interface around them is German today.

A slide of this kind is the smallest working one:

```html
<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="folie-mass" content="1600x900" />
		<title>Hello, group</title>
		<link rel="stylesheet" href="../../schriften.css" />
		<link rel="stylesheet" href="../../theme/theme.css" />
		<link rel="stylesheet" href="../../theme/slide-theme.css" />
		<style>
			body {
				margin: 0;
			}
		</style>
	</head>
	<body class="bw-slide">
		<header class="bw-slide__titlebar">
			<h1 class="bw-slide__title">Hello, group</h1>
		</header>
		<main class="bw-slide__body">
			<p class="bw-slide__lead">Put a note next to this slide.</p>
		</main>
	</body>
</html>
```

The paths `../../` lead from `start/01-hello/` up to the course folder. A slide in a deeper folder needs more `../`.

### The look of the slides

`theme/theme.css` and `theme/slide-theme.css` are the Boardwalk design system. A slide with `class="bw-slide"` on the body gets a title bar (`bw-slide__titlebar`, `bw-slide__heading`, `bw-slide__section`, `bw-slide__title`, `bw-slide__meta`), a body area (`bw-slide__body`), a lead paragraph (`bw-slide__lead`), cards (`bw-slide-card`, `bw-slide-card__title`) and buttons (`bw-slide-button`). The demo course is the reference: open `content-quellen/demo/tour/` and look at the slides before you write your own.

`bw-slide__body` lays out its children **side by side in a row**, each as a column. A lead paragraph followed directly by a list therefore ends up as two columns next to each other, out of line. Put content that belongs together into one `bw-slide-card`: inside a card, everything stands one below the other. Two or three cards next to each other make two or three columns of equal width. A slide with a statement and a task looks like this (only the body is shown, the rest is as in the smallest slide above):

```html
<main class="bw-slide__body">
	<div class="bw-slide-card">
		<p class="bw-slide__lead">The finer you grind, the more taste the water takes out.</p>
		<ul>
			<li>Too fine: bitter and dry, the water runs slowly.</li>
			<li>Too coarse: sour and thin, the water runs fast.</li>
		</ul>
	</div>
	<div class="bw-slide-card">
		<h2 class="bw-slide-card__title">Your turn</h2>
		<p>Change one value per try and taste again.</p>
	</div>
</main>
```

The cards fill the height of the slide, and their text starts at the top. A card with a fixed width, as in `content-quellen/demo/tour/02-slide-and-canvas/`, gets `flex: none; width: 640px;` in the `<style>` of the slide.

To give a course its own look, change the tokens at the top of `content-quellen/<id>/theme/theme.css`, in the block "Rebrand tokens":

- `--module-accent` and `--module-accent-dark`: the course colour. The dark one is used for text and needs a contrast of 4.5 to 1 on white.
- `--color-brand`, `--font-sans`, `--radius-base` and the logo files `theme/logo.svg` and `theme/icon.svg`.

For your own font, put the font files (`.woff2` or `.woff`) into `public/fonts-ofl/<font-name>/`, add `@font-face` rules for them to `content-quellen/<id>/schriften.css` (the URLs are relative to that file, `../../public/fonts-ofl/<font-name>/<file>.woff2`) and put the family first in `--font-sans`. Only open-licence fonts belong into the repository, and the content check accepts font files only in that folder.

## The ready-made elements

Each element below has a minimal example. The elements work on the board, and the preview shows them too.

### Copy text

A text that people copy with one click, for example a prompt. Mark an element with `data-miro="code"`. A copy icon appears at its top right. Give it a title with `data-miro-titel`. Leave about 60 pixels free at the top right of the element for the icon.

```html
<pre data-miro="code" data-miro-titel="Prompt" style="white-space: pre-wrap">
Summarise the notes on our board in three bullet points.</pre
>
```

### Download

A file that people download from a card below the slide. Put the file into the slide folder and name it in the head:

```html
<meta name="kursboard-datei" content="handout.csv" data-titel="Handout" />
```

The file type must be `.csv`, `.txt`, `.xlsx`, `.pdf`, `.json` or `.md`, at most 5 MB. You can list several `meta` lines. The slide itself should say that the file is below it.

### Quiz

Four answers per question, one correct, steered by the trainer. Full rules and the wording of the questions: [`docs/components/quiz.md`](../components/quiz.md). Short version:

1. Write `quiz.json` in the slide folder:

   ```json
   {
   	"titel": "Quick quiz",
   	"fragen": [
   		{
   			"frage": "Who steers the quiz?",
   			"antworten": ["The trainer", "Every participant", "The server alone", "Nobody"],
   			"richtig": 0,
   			"begruendung": "The trainer starts, resolves and ends the quiz."
   		}
   	]
   }
   ```

   From 1 to 20 questions, exactly four answers each, `richtig` counts from 0. A long dash in the text is an error. Write the questions in the language of the course. The field names stay as shown.

2. Generate the still image of the quiz area. Never write it by hand:

   ```bash
   ./node_modules/.bin/tsx scripts/board-content/quiz-standbild.ts content-quellen/mini/start/03-quiz/quiz.json --folie 1600x900 > quiz-block.html
   ```

   The command prints the block, here into `quiz-block.html` in the root of the clone, outside the course folder. Delete that file once the block is in the slide. The block begins with `<section data-quiz="quiz.json" …>`. It is 1080 by 746 pixels on a 1600 slide.

3. Paste the block into the body of `folie.html` and plan the slide around it. The slide needs the size meta and the colours `--module-accent` and `--module-accent-dark` (the theme provides them). A slide that holds only the quiz can look like this:

   ```html
   <style>
   	body {
   		margin: 0;
   	}
   	.quiz-slide {
   		flex-direction: row;
   		align-items: center;
   		justify-content: center;
   	}
   </style>
   …
   <body class="bw-slide quiz-slide">
   	<!-- replace this line with the content of quiz-block.html -->
   </body>
   ```

If you change the title, the number of questions or any question, generate the block again and replace it in the slide.

### Interactive area

A small web page that runs only for the person who clicks it, for example an exercise or a game. The slide holds an element with `data-interaktiv="<file>.html"`, a still image or description inside it, and a button with `data-interaktiv-start`:

```html
<div
	data-interaktiv="page.html"
	data-interaktiv-titel="Click page"
	style="flex: 1; display: grid; place-items: center"
>
	<button class="bw-slide-button" type="button" data-interaktiv-start>Try it</button>
</div>
```

The file `page.html` lies in the slide folder. Its rules:

- It is one self-contained page. Everything is inline: styles, scripts, images as `data:` addresses. The import refuses `src`, `href`, `url()` to anything except `#…` and `data:`, and refuses `<link>`, `<base>` and frames.
- It runs sealed off from the board, without network, in a frame that only allows scripts.
- Leave about 140 by 60 pixels free at the top right: the board puts a „Fertig“ (done) button there. Esc or a click beside the area also closes it.
- Only the person who clicks sees it. Nothing is saved or shared.

### Trainer notes

Every slide has a `leitfaden.md` next to `folie.html` (or `"leitfaden": false` in its frame in `board.json`). The board shows it to trainers next to the slide.

```markdown
---
depth: medium
duration: 2min
---

# Show

- Click the copy icon and paste the text somewhere.
- Open the card below the slide and download the handout.

# Ask or try

- Which of these would you use in your own work?
```

- `depth` is `deep`, `medium` or `mention`. `duration` is a number with `min`, for example `12min`.
- Sections start with `# Heading`. Below are lists (`- `, one deeper level with two spaces) or paragraphs. Inline: `**bold**` and `` `code` ``. Deeper nesting or an open `**` is an error.
- Write what the trainer does and needs to know. Do not repeat what the slide says.
- A missing file ends the import with exit code 1 and the message `Kein Leitfaden für <folder> (<folder>/leitfaden.md fehlt)`.

### Public trainer guide

Set `"guide": "public"` and `"leitfadenOeffentlich": true` in `board.json` and everyone on the board, participants included, can read the notes. The notes then become part of the pack under `public/board-content/<id>/leitfaden-oeffentlich.json`. Use it for a course that teaches how to teach, not for notes with solutions.

### Paths

A fork in the course: two alternative sequences of slides of the same length, drawn as two lanes between a slide before and a slide after. In `board.json`:

```json
"wege": [
  {
    "vor": "mini-01-hello",
    "oben": { "frames": ["mini-02-copy"], "weg": "Path A" },
    "unten": { "frames": ["mini-03-quiz"], "weg": "Path B" },
    "nach": "mini-04-try"
  }
]
```

The values are the `frame` ids. `vor` and `nach` are optional. The import accepts this for a course in this repository and reports `Folgen von Paarfolien (Weichen): 1`. A path that names an unknown frame is dropped with a note. The drawing of the lanes on the board was not checked in this guide, so look at it in the preview and place the paired slides one above the other.

## Import

```bash
./node_modules/.bin/tsx scripts/board-content/import.ts --modul mini
```

`--modul` is the course id, the name of the folder under `content-quellen/`. A run takes a few seconds. At the end it prints a summary. The lines to read:

```text
[1/3] ok 0,00 % start-01-hello          each slide and how far the board's view differs from your HTML
Treue: Median 0,00 %, Max 0,00 %, Grenzwert 0,50 %
Leitfaden: 3 von 3 Frames zugeordnet …
```

`Treue` means fidelity. The import renders each slide twice, as your original `folie.html` and as the board will show it, and compares the pixels. More than 0.5 percent of different pixels on a slide is a failure. The exit code is 0 when everything is fine and 1 when a slide fails the check or a trainer note is missing. The files are written anyway, so you can look at them.

To see the difference, add `--diff-ordner <folder>`. For each failing slide the import writes `<slug>.png` with the original, the board's view and the difference in red side by side. The slug is the group and the folder name joined by a hyphen, for example `start-01-hello`.

The hint `Quelle hat nicht committete Änderungen` only says that the Git commit it records does not contain your latest files. Ignore it while you work.

### What the messages mean

| Message                                                                                                    | Cause and fix                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ABWEICHUNG 3,48 % <slug>` and `<n> Folie(n) verfehlen den Treue-Check`                                    | The board shows the slide differently from your HTML. First check `body { margin: 0; }`. Then look at the difference image. Content that is created by JavaScript, or styles on `html` or `body` other than the margin, are other causes. |
| `css-host-selector`, `css-part-selector`, `css-slotted-selector`                                           | The CSS styles the shadow host or reaches into the slide's shadow tree. Style the slide's own elements instead; on `:root` set custom properties only.                                                                                    |
| `css-position-fixed`, `css-position-sticky`                                                                | `position: fixed` or `sticky`. Use `position: absolute` inside a `position: relative` wrapper.                                                                                                                                            |
| `url-userinfo`, `link-download-external`, `attributes-too-many`, `time-budget`                             | A link with a user name in the address, `download` on a link that does not point to a document of the course, an element with more than 64 attributes, or a check that took longer than its time budget (2 s by default).                 |
| `Externes Stylesheet „https://…“ in …/folie.html`                                                          | A stylesheet comes from the internet. Copy the file into the course folder and link it with a relative path.                                                                                                                              |
| `Datei fehlt: <path> (Adresse „…“ in <folder>)`                                                            | An image, font or other file named in the HTML or CSS does not exist. Fix the path.                                                                                                                                                       |
| `<path> liegt nicht im Modul`                                                                              | A file lies outside the course folder. Copy it into the course folder.                                                                                                                                                                    |
| `Adresse „/…“ zeigt auf die Wurzel des Dateisystems`                                                       | An address starting with `/` in a slide. Use a relative path.                                                                                                                                                                             |
| `Kein Leitfaden für <folder>`                                                                              | `leitfaden.md` is missing. Write it, or set `"leitfaden": false` on the frame.                                                                                                                                                            |
| `Standbild passt nicht zur Fragedatei, mit quiz-standbild.ts neu erzeugen`                                 | The still image in the slide is out of date. Generate it again and paste it in.                                                                                                                                                           |
| `„antworten“ enthält einen Gedankenstrich`                                                                 | A long dash in `quiz.json`. Use a comma or a colon.                                                                                                                                                                                       |
| `„richtig“ muss eine ganze Zahl von 0 bis 3 sein`                                                          | `richtig` is not 0, 1, 2 or 3.                                                                                                                                                                                                            |
| `kursboard-datei „…“ … die Endung „.exe“ ist nicht erlaubt (erlaubt: .csv, .txt, .xlsx, .pdf, .json, .md)` | The download has a file type that is not allowed.                                                                                                                                                                                         |
| `… bindet etwas ein, auf dem Board läuft die Datei ohne Netz (<img src="https://…">)`                      | The interactive page loads something from outside. Make it self-contained.                                                                                                                                                                |
| `ENOENT … <folder>/folie.html`                                                                             | `folie` in `board.json` names a folder that does not exist.                                                                                                                                                                               |
| `Kurs „<id>“ gibt es nicht: weder content-quellen/<id>/board.json …`                                       | The id after `--modul` is wrong, or `board.json` is missing.                                                                                                                                                                              |
| `rev-parse HEAD … unknown revision`                                                                        | The clone has no commit yet. Make one.                                                                                                                                                                                                    |
| `No browser found for rendering slides …`                                                                  | See "What you need on the machine".                                                                                                                                                                                                       |

After an error the previous output of the course may still be in place and stale. Fix the cause and run the import again.

## Check the pack

```bash
npm run content:check -- mini
```

It checks the finished pack against the allowlist (elements, attributes, addresses, CSS, fonts, quiz and interactive files) and prints `mini: ok` or lists findings. One finding to know: fonts must lie in `public/fonts-ofl/<folder>/` as `.woff2` or `.woff`, otherwise the manifest check fails with a message about `schriften`.

## The loop

1. Write or change one slide.
2. Run the import for the course.
3. Look at the slide (next section).
4. Fix what is wrong. Repeat from step 2.
5. When all slides are done, run `npm run content:check -- <id>` and the checklist below.
6. To put the course on a running server, run `npm run push` (next section).

Work in small steps, a slide or two at a time. Look at every slide that holds a quiz, a copy text or a download in the preview, because only the preview shows the interactive parts.

## Put it on a running server

Instead of committing the generated files and rebuilding the server, you can upload the built course to a server that already runs. This is the second way next to the build; both work side by side.

You need an API key with the rights „Kurse lesen“ (`read`) and „Inhalte schreiben“ (`content:write`). A trainer creates it in the board under ☰ → „Einstellungen …“ → „Zugangsschlüssel für Agenten“; it is shown once. Put it into the environment variable `BOARDWALK_API_KEY` (never into an argument, never into a file in the repository):

```bash
BOARDWALK_API_KEY=bw_... npm run push -- --course mini --server https://board.example.org
```

- `--dir <folder>` is the built course folder; it defaults to `public/board-content/<course>/` (the output of the import). The trainer guide is taken from `server/board-content/<course>/leitfaden.json` when it exists.
- `--name "<display name>"` names the course when the command creates it.
- `--activate` makes the new version the current one. Without it the version is published but not used yet; the trainer activates it in the settings, section „Kurse“.
- `--rollback` makes the version before the current one current again.

The command creates the course if the server has no uploaded course of that id, uploads only the files whose hash differs from the draft on the server, deletes draft files that are not in the folder, and publishes. It prints the version, the preview address and any slides that disappear compared to the current version: notes, hidden-slide marks, quiz runs and text edits attached to those slides become orphaned, so keep the frame ids of slides that stay. If the server finds something wrong in a file it prints the file, the line, the rule and what is wrong, publishes nothing and exits with 1. Fix the slide in the source, run the import again and push again. Nothing is repaired on the server.

What changes where: the template and every **new** course board of that course use the current version; existing course boards keep the slides they were created with; an open board shows the new version after a reload. If your course has the same id as a built-in one, the uploaded current version takes its place until someone clicks „Zurück zur mitgelieferten Fassung“. A server can switch uploading off (`BOARD_UPLOADS=off`); the command then says so.

## Look at the result

**The slide as written.** This shows your `folie.html` exactly as the check sees it, at full size:

```bash
./node_modules/.bin/playwright screenshot --channel chrome --viewport-size 1600,900 "file://$PWD/content-quellen/mini/start/02-copy/folie.html" /tmp/slide.png
```

Open `/tmp/slide.png` (images can be read like any file). Use `--channel msedge` if you have Edge instead of Chrome, and leave `--channel chrome` out if you installed Playwright's browser.

**The slide on the board.** Start the preview and open it:

```bash
npm run dev
```

Open `http://localhost:5173/?dev=1&modul=mini` (use your course id). `dev=1` skips the sign-in. You see the overview. Press the right arrow to go to the next slide, the left arrow to go back. If port 5173 is busy, start with `npm run dev -- --port 5180`. The rendered thumbnails the import makes are in `public/board-content/<id>/thumbs/<slug>.webp` (480 pixels wide) and `thumbs-s/` (160 pixels). They are for the slide overview, too small to judge text.

In the preview you see the slides, the copy icon, the download card, the interactive area and the quiz card, which runs for you alone. You do not see other people, saved notes or the trainer guide of a course with `guide: staff`. The trainer guide button is available when the guide is public.

**With accounts.** To try the course as a trainer and as a participant, follow "Try it with a group" in the [README](../../README.md#try-it-with-a-group).

## Checklist before you report back

- [ ] `board.json` has `name`, `order`, `guide`, `gruppen` and one frame per slide folder, with unique `frame` ids.
- [ ] Every `folie.html` has the size meta, `body { margin: 0; }` and relative links only.
- [ ] Every slide has `leitfaden.md`, or `"leitfaden": false` on its frame.
- [ ] The import exits with 0 and the line `Treue` shows a maximum below the limit.
- [ ] `npm run content:check -- <id>` prints `<id>: ok`.
- [ ] You looked at every slide as a picture and nothing is cut off, overlapping or unreadable.
- [ ] Quiz slides, copy texts, downloads and interactive areas work in the preview.
- [ ] Slide text has no long dashes and no filler. The trainer notes do not repeat the slide.
- [ ] You did not edit anything under `public/board-content/` or `server/board-content/` by hand, and you did not touch `content-quellen/demo/` or `tests/`.
- [ ] You listed for the person which files you added and the address that opens the course.

Commit the course folder `content-quellen/<id>/` and the generated files `public/board-content/<id>/`, `server/board-content/<id>/` and the two `courses.json` files together. A server that is built from the clone serves exactly what is committed.

## What is not possible yet

- Uploading from the browser. Uploading is done with `npm run push`, see above; hosting is described in [`docs/self-hosting.md`](../self-hosting.md).
- An MCP server for creating boards. This guide is the way until then.
- An English interface. The board around the slides is German today; slides can be in any language.
- Fonts that are not open licence: the content check accepts font files only in `public/fonts-ofl/`.
- Explainer videos and course sources outside this repository: they need an import adapter, which is not covered here.
- Several quiz answers, free-text answers, timed quizzes.
