# Building a course with a coding agent

This guide is for a coding agent (Claude Code, Codex or similar) that works in a clone of this repository and builds a course for a person who is not a programmer. The person says what the course is about. You write the slides, turn them into a board, look at the result and report back.

Everything here was checked against the code and by building a small course from this text alone. Commands are meant to be run from the root of the clone.

## What the person expects

The person has probably read the [picture guide](../guide/README.md). It shows each feature with a picture and a prompt, and people paste these prompts. So expect short requests in plain words and do the technical part without asking about it.

- **Decide for yourself** what you can decide: the course id, folder names, layout, colours that fit the topic, wording. Ask only for facts you cannot know, and ask all questions at once before you start.
- **Say what you did in plain words.** No file names, no commands, no HTML. The person wants to know what is on the slides and which link to open.
- **Do not invent facts.** If a number, a name or a rule matters and you are not sure of it, say so at the end, with the slide.

| The person says                                               | What you do                                                                                                                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Build a board for my workshop"                               | The whole guide below, from "Start a new course" to "Show the course to the person"                                                                                                                                          |
| "Add a quiz, a video, a file, an exercise"                    | "The ready-made elements"; a quiz and a video each get a slide of their own                                                                                                                                                  |
| "Room for sticky notes"                                       | "A slide the group works on"                                                                                                                                                                                                 |
| "Slide 4 is too full", "change the text"                      | Change `folie.html`, import, look at the picture. Boards that run with `npm start` take the new slides over by themselves                                                                                                    |
| "Use our colours and our logo"                                | "The look of the slides"                                                                                                                                                                                                     |
| "Check my slides", "make it look better", "it sounds like AI" | [`good-slides.md`](good-slides.md), "The review before you report back"                                                                                                                                                      |
| "A board for the next group", "the links"                     | `npm start -- --course <id> --group "<name>"`; without arguments it prints the links of all boards                                                                                                                           |
| "People outside my network"                                   | `npm start -- --share`                                                                                                                                                                                                       |
| "Put it on my server"                                         | [`docs/self-hosting.md`](../self-hosting.md), later "Put it on a running server"                                                                                                                                             |
| "The menus in German"                                         | `BOARD_LANGUAGE=de npm start`                                                                                                                                                                                                |
| "Stop the board"                                              | `npm start -- --stop`                                                                                                                                                                                                        |
| "Is there a newer version?"                                   | Commit the person's courses, then `git pull --no-rebase --no-edit`, `npm install`, stop and start again. Boards and links stay. On a conflict in `courses.json` keep either side and import a course again, that rebuilds it |
| "I lost my trainer link"                                      | `npm start` prints it again                                                                                                                                                                                                  |

## What you need on the machine

- **Node.js 22 or newer**, and `npm install` run once in the clone. Newer npm versions warn that some packages have install scripts that are not approved (esbuild, fsevents). The board and the import work without them, so you can ignore the warning.
- **A browser that the import can start.** The import renders every slide in a headless browser to check that the board shows what you wrote. It tries the browser that Playwright downloads, then Google Chrome, then Microsoft Edge. Most computers have Chrome or Edge, so usually nothing is needed. If none is found the import stops with this message: `No browser found for rendering slides. Install Google Chrome or Microsoft Edge, or let Playwright download its own browser with: ./node_modules/.bin/playwright install chromium`. Do one of the two.
- No network is needed while you build. No account, no Python.

## What a course is

A course is a folder `content-quellen/<id>/` (the folder name is German and means "content sources"). The id is lowercase letters, digits and single hyphens, for example `intro-to-sql`, 40 characters at most. The ids `assets`, `backups`, `quarantine` and `snapshots` are taken.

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

`board.json` sits in the course folder. This is enough for three slides:

```json
{
	"name": "Mini course",
	"order": 10,
	"guide": "staff",
	"frames": [
		{ "folie": "start/01-welcome" },
		{ "folie": "start/02-copy" },
		{ "folie": "start/03-quiz" }
	]
}
```

The import derives everything else for each slide: the id from the folder (`start-01-welcome`), the title from the `<title>` of the slide, the group from the first folder (`start`) and the position on the board, one row per group from left to right. Slides are shown group by group and, inside a group, in the order of the number at the start of the folder name (`01-`, `02-`).

To put a slide between `02-…` and `03-…` later, name its folder `02b-…` and add it to `frames`. Nothing has to be renamed, so the notes on running boards stay with their slides. To take a slide out, remove its entry and its folder. Do not write "3 / 12" on your slides: the board shows the number below the slide, and a written one is wrong as soon as you add a slide. (The demo has such numbers because its slides stay the same.)

| Field          | Meaning                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | The course name shown in the menus. Required.                                                                                          |
| `order`        | A number. Courses are listed by it, lowest first. Required.                                                                            |
| `guide`        | `staff` (only trainers read the trainer guide, the usual choice), `public` (everyone reads it) or `none` (no trainer guide). Required. |
| `frames`       | The list of slides. Required.                                                                                                          |
| `gruppen`      | Optional. The group names in course order, for example `["day1", "day2"]`. Without it, the groups appear in the order of `frames`.     |
| `gruppenNamen` | Optional. Display names, for example `{ "day1": "Day 1" }`. Without it the board shows the group name with a capital first letter.     |
| `schriften`    | Optional. The file name of the stylesheet with your own fonts, normally `schriften.css`.                                               |
| `default`      | Optional. `true` makes this the course that people without a course open. Without it, the first by `order`.                            |
| `wege`         | Optional. Two alternative paths through a few slides, see "Paths".                                                                     |

Each entry of `frames` needs only `folie`:

| Field                      | Meaning                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `folie`                    | The slide folder relative to the course folder, for example `day1/01-welcome`. Required.                            |
| `frame`                    | Optional. A unique id of the slide. Set it before you rename a folder, so that notes on boards stay with the slide. |
| `titel`                    | Optional. The title in the slide list and the navigation, at most 300 characters. Default: the `<title>`.           |
| `gruppe`                   | Optional. One of the groups. Default: the first folder of `folie`.                                                  |
| `x`, `y`, `breite`, `höhe` | Optional, for all slides or for none. A slide of 1600 by 900 pixels has `breite` 4267 and `höhe` 2400.              |
| `leitfaden`                | Optional. `false` means this slide has no trainer notes.                                                            |
| `optional`                 | Optional. `true` leaves the slide out while a file named in its `data-interaktiv-dateien` is missing.               |

The names `höhe` and `breite` keep their umlaut and must be spelled exactly so.

## Plan the course first

Read [`good-slides.md`](good-slides.md) first. It has the rules for wording, pictures and design, with examples, and the review at the end.

A course that works for a group is more than text on slides. Plan it in this order, before you write HTML:

1. **What the group can do afterwards.** Every slide serves this. Leave out what does not.
2. **A rhythm of input and activity.** After two or three slides that explain, the group does something: a quiz, sticky notes, an exercise, a question to discuss.
3. **One idea per slide.** The title says what the slide shows. Around 40 words are plenty; what the trainer says goes into the trainer notes.
4. **Something to look at.** Draw an inline SVG for a process, a comparison or a timeline, and use a photo for a real thing. A slide with only bullet points is the exception. The theme draws every SVG as an outline (`fill: none`, line in the text color), so give a filled shape its own `style="fill: …"`.
5. **A first slide** with the title and what the group will do, and **a last slide** with what everyone takes home or tries next.

Then keep the slides readable: body text of at least 26 pixels, captions of at least 22, one accent colour, the same margins on every slide (the theme has them), and no more than one highlighted element per slide.

Choose a colour that fits the topic and set `--module-accent` and `--module-accent-dark` in the theme of the course, so that it does not look like the demo.

### A slide the group works on

For sticky notes, photos or drawings the slide needs an empty area with a clear label. Everything the group adds lies on top of the slide. A sticky note is about 150 by 150 pixels on a 1600 slide, so for 12 people plan an area of at least 1200 by 500 pixels.

```html
<main class="bw-slide__body">
	<div class="column"><h2>What went well</h2></div>
	<div class="column"><h2>What was hard</h2></div>
</main>
```

```css
.column {
	flex: 1;
	padding: 24px 32px;
	border: 3px dashed var(--color-border-strong);
	border-radius: var(--slide-radius);
}
.column h2 {
	font-size: 30px;
}
```

Say on the slide what to do ("Press N, click into a column, type").

## Start a new course

Copy the look and the fonts from the demo, which ships with the repository:

```bash
mkdir -p content-quellen/mini/start/01-welcome
cp -r content-quellen/demo/theme content-quellen/demo/schriften.css content-quellen/mini/
```

Then write `board.json` and the slides. Every path below is relative to the course folder.

## What a slide is

A slide is one HTML file, `folie.html`, with a fixed size. The board shows it as a page on the canvas. These rules are enforced:

1. **Size.** The head has `<meta name="folie-mass" content="1600x900">`. Use `1600x900` (16:9). Without this meta the import assumes 1200x900, renders the slide at that size, and the check still passes **without any message**, so never leave it out.
2. **Style.** Link the stylesheets with relative paths: the fonts, the theme and, if you have one, your own. Embedded `<style>` is fine too. External addresses (`https://…`) are an error.
3. **No margin.** Put `body { margin: 0; }` into a `<style>` of the slide. The browser adds a margin of 8 pixels that the board does not, and the fidelity check then fails with about 3 percent.
4. **Files.** Images and other files are referenced relative to the slide folder and must lie inside the course folder. A missing file or a file outside the course folder is an error. Raster images are shrunk automatically. SVG is fine.
5. **Allowed content.** Text (headings, `p`, `div`, `section`, `span`, `b`, `em`, `small`, `sub`, `sup`, `mark`, `q`, `code`, `kbd`, `blockquote`, `figure`), images, SVG without `filter`, `pattern` and `animate`, tables, lists, buttons (`type="button"`) and links to `http`, `https` or `mailto` addresses. Not allowed: `script`, `iframe`, `object`, `embed`, `form`, `input`, `textarea`, `select`, `link` and `meta` in the body, `@import`, and `@font-face` in a slide. No JavaScript runs on a slide. Anything that needs scripting is an interactive area, see below.
6. **Limits.** At most 512 KB of HTML per slide, at most 20,000 elements, at most 64 attributes on one element, and the check reports at most 100 findings per file (then `too-many-findings`).
7. **Stay inside the slide.** A slide cannot style the box it is shown in or leave it. `position: fixed` and `position: sticky` are errors (use `position: absolute` inside a `position: relative` wrapper). `:host`, `:host(…)`, `:host-context(…)`, `::part(…)` and `::slotted(…)` are errors. `:root` may set custom properties only (`--name: value`): the board turns `:root` into `:host`, so a `:root { overflow: … }` rule is an error too. The board clips every slide to its frame anyway, so anything that sticks out is cut off and takes no clicks.
8. **Links.** Links on a slide can be clicked on the board. A link to the internet opens in a new tab: write `target="_blank"` and `rel="noopener noreferrer"` (the board adds them if you forget, and never lets a link replace the board page). No user name in the address (`https://user:pass@host/`), no other `target` value, and `download` only on a link to a document of the course (`docs/…`).
9. **Language.** Write the slides in the language of the course, and set it in `<html lang>`. The board interface around them is English by default. Each person can switch it to German under ☰ → "Settings …", and `BOARD_LANGUAGE=de npm start` makes German the default.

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

The paths `../../` lead from `start/01-welcome/` up to the course folder. A slide in a deeper folder needs more `../`.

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

The cards fill the height of the slide, and their text starts at the top. With only a few lines in it, the lower half of a card stays empty, and the import says so. Then put the space to use: larger text (`font-size: 34px` for the text of the card), a drawing or a large number at the top. If that is too much, make the row only as tall as its text: `<main class="bw-slide__body" style="flex: none; margin-block: auto">`. Do not center the text inside cards that stand side by side, their headings then start at different heights. A card with a fixed width, as in `content-quellen/demo/tour/02-slide-and-canvas/`, gets `flex: none; width: 640px;` in the `<style>` of the slide.

To give a course its own look, change the tokens at the top of `content-quellen/<id>/theme/theme.css`, in the block "Rebrand tokens":

- `--module-accent` and `--module-accent-dark`: the course colour. The dark one is used for text and needs a contrast of 4.5 to 1 on white.
- `--color-brand`, `--font-sans`, `--radius-base` and the logo files `theme/logo.svg` and `theme/icon.svg`.

To put the logo on the slides, copy the file into the course folder (`content-quellen/<id>/logo.svg`, SVG, PNG or WebP) and add it to every slide, right before `</body>`:

```html
<img class="logo" src="../../logo.svg" alt="Name of the organisation" />
```

Its place belongs into one shared stylesheet of the course that every slide links after the theme, for example `content-quellen/<id>/course.css`. Keep the content out of its way:

```css
.bw-slide {
	position: relative;
}
.bw-slide .logo {
	position: absolute;
	right: 36px;
	bottom: 16px;
	height: 44px;
}
.bw-slide .bw-slide__body {
	padding-bottom: 80px;
}
```

The background of the slides and the title bar take their colours from variables further down in `theme.css` (`--slide-bg`, `--slide-card-bg`, `--slide-card-border`) and from `.bw-slide__titlebar`. Set them in the same shared stylesheet.

For your own font, put the font files (`.woff2` or `.woff`) into `public/fonts-ofl/<font-name>/`, add `@font-face` rules for them to `content-quellen/<id>/schriften.css` (the URLs are relative to that file, `../../public/fonts-ofl/<font-name>/<file>.woff2`) and put the family first in `--font-sans`. Only open-licence fonts belong into the repository, and the content check accepts font files only in that folder.

## The ready-made elements

Each element below has a minimal example. The elements work on the board, and the preview shows them too.

### Copy text

A text that people copy with one click, for example a prompt. Mark an element with `data-miro="code"`. A copy icon appears at its top right. Give it a title with `data-miro-titel`. Leave about 60 pixels free at the top right of the element for the icon.

```html
<pre data-miro="code" data-miro-titel="Prompt" style="white-space: pre-wrap">
Summarise the notes on our board in three bullet points.</pre>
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

   From 1 to 20 questions, exactly four different answers each, `richtig` counts from 0. The title has at most 80 characters, a question 200, an answer 90, the explanation (`begruendung`) 240. A long dash in the text is an error. Write the questions in the language of the course. The field names stay as shown.

2. Put an empty area into `folie.html`. Give the quiz a slide of its own, because it fills most of the slide:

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
   	<section data-quiz="quiz.json"></section>
   </body>
   ```

The import draws the start picture of the quiz into the empty area, in the language of `<html lang>` (German or English). The area is 1080 by 746 pixels on a 1600 slide. The slide needs the size meta and the colours `--module-accent` and `--module-accent-dark` (the theme provides them). You can change `quiz.json` at any time and import again.

### Video

An element with `data-video` marks the area in which a video plays:

```html
<div
	data-video="film.mp4"
	data-video-title="Welcome"
	data-video-subtitles="film.vtt"
	style="flex: 1"
></div>
```

The value is an MP4 file in the slide folder (50 MB at most) or a link to a YouTube video or a Google Drive file. `data-video-title` and `data-video-subtitles` are optional, and subtitles (`.vtt`) work only with a file. The area must be at least 320 by 180 pixels. Leave it empty, then the import draws a picture with a play sign: for a file a still from the film, for a link a dark area. Do not put a link, a quiz, a copy text or an interactive area inside it.

Git ignores the built MP4 files (`public/board-content/<id>/videos/`, except the demo). A server that is built from a clone therefore needs the file copied there by hand. `npm start` on this computer and `npm run push` take it along. After a `git checkout` of an older version, run the import again, then the film is there. A YouTube link avoids all this.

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
- Its window is as large as the area on the slide, in slide pixels (for example 1400 by 500), and is scaled down together with the slide. Design it for that size with fixed sizes: text of at least 28 pixels, buttons at least 64 pixels high. `vw`, `vh` and `clamp()` make the text too small. The fonts of the course are available under their names, for example `font-family: "Atkinson Hyperlegible Next"`.
- Leave about 140 by 60 pixels free at the top right: the board puts a "Done" button there. Esc or a click beside the area also closes it.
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

A fork in the course: two alternative sequences of slides of the same length, drawn as two lanes between a slide before and a slide after. In `board.json`, with four slides `start/01-welcome` to `start/04-try`:

```json
"wege": [
  {
    "vor": "start-01-welcome",
    "oben": { "frames": ["start-02-copy"], "weg": "Path A" },
    "unten": { "frames": ["start-03-quiz"], "weg": "Path B" },
    "nach": "start-04-try"
  }
]
```

The values are the slide ids: `frame` if you set it, else the folder with hyphens. `vor` and `nach` are optional. The import summary counts the paths (`Folgen von Paarfolien (Weichen): 1`). A path that names an unknown slide is dropped with a `Hinweis:`. Set `x` and `y` for all slides to place the paired slides one above the other, and look at the result in the preview.

## Import

```bash
./node_modules/.bin/tsx scripts/board-content/import.ts --modul mini
```

`--modul` is the course id, the name of the folder under `content-quellen/`. A run takes a few seconds. It works with and without Git. At the end it prints a summary. The lines to read:

```text
[1/3] ok 0,00 % start-01-welcome          each slide and how far the board's view differs from your HTML
Treue: Median 0,00 %, Max 0,00 %, Grenzwert 0,50 %
Hinweis: start/01-welcome: the text "…" is cut off by the edge of the slide (34 px too long). Shorten it or make room
Leitfaden: 3 von 3 Frames zugeordnet …
```

`Treue` means fidelity. The import renders each slide twice, as your original `folie.html` and as the board will show it, and compares the pixels. More than 0.5 percent of different pixels on a slide is a failure. The exit code is 0 when everything is fine and 1 when a slide fails the check or a trainer note is missing. The files are written anyway, so you can look at them.

To see the difference, add `--diff-ordner <folder>`. For each failing slide the import writes `<slug>.png` with the original, the board's view and the difference in red side by side. The slug is the group and the folder name joined by a hyphen, for example `start-01-welcome`.

### Read and fix the hints

A line that starts with `Hinweis:` does not stop the import and the exit code stays 0. It is almost always a mistake that the person would see. Fix every one and import again. The hints name:

- text that is cut off by the edge of the slide or by the box around it, or that is too large for its card,
- a video, quiz or exercise that reaches the lower edge of the slide,
- text that is smaller than 18 px, too pale for its background, on top of another text or closer than 24 px to the edge,
- cards side by side whose headings start at different heights,
- more than 130 words on a slide,
- a long dash, a placeholder that was not filled in, or an empty phrase,
- a picture that is blurry, stretched or has no `alt`,
- a counter on the slide ("3 / 12") that no longer fits,
- two slides on top of each other on the board,
- a folder with a `folie.html` that `board.json` does not list, so it is not on the board,
- a unit like `vw` or `vh`, or an `@media` rule, that depends on the window of the viewer,
- a path in `wege` that was dropped.

### What the messages mean

Some messages of the import are German. The table quotes them as printed.

| Message                                                                                                    | Cause and fix                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ABWEICHUNG 3,48 % <slug>` and `<n> Folie(n) verfehlen den Treue-Check`                                    | The board shows the slide differently from your HTML. First check `body { margin: 0; }`. Then look at the difference image. Content that is created by JavaScript, or styles on `html` or `body` other than the margin, are other causes. |
| `element-not-allowed`                                                                                      | The slide uses an element that is not in the list under "What a slide is", point 5. The message names the slide. Use a `div` or a `span`.                                                                                                 |
| `css-host-selector`, `css-part-selector`, `css-slotted-selector`                                           | The CSS styles the shadow host or reaches into the slide's shadow tree. Style the slide's own elements instead; on `:root` set custom properties only.                                                                                    |
| `css-position-fixed`, `css-position-sticky`                                                                | `position: fixed` or `sticky`. Use `position: absolute` inside a `position: relative` wrapper.                                                                                                                                            |
| `url-userinfo`, `link-download-external`, `attributes-too-many`, `time-budget`                             | A link with a user name in the address, `download` on a link that does not point to a document of the course, an element with more than 64 attributes, or a check that took longer than its time budget (2 s by default).                 |
| `Externes Stylesheet „https://…“ in …/folie.html`                                                          | A stylesheet comes from the internet. Copy the file into the course folder and link it with a relative path.                                                                                                                              |
| `Datei fehlt: <path> (Adresse „…“ in <folder>)`                                                            | An image, font or other file named in the HTML or CSS does not exist. Fix the path.                                                                                                                                                       |
| `<path> liegt nicht im Modul`                                                                              | A file lies outside the course folder. Copy it into the course folder.                                                                                                                                                                    |
| `Adresse „/…“ zeigt auf die Wurzel des Dateisystems`                                                       | An address starting with `/` in a slide. Use a relative path.                                                                                                                                                                             |
| `Kein Leitfaden für <folder>`                                                                              | `leitfaden.md` is missing. Write it, or set `"leitfaden": false` on the frame.                                                                                                                                                            |
| `„antworten“ enthält einen Gedankenstrich`                                                                 | A long dash in `quiz.json`. Use a comma or a colon.                                                                                                                                                                                       |
| `„richtig“ muss eine ganze Zahl von 0 bis 3 sein`                                                          | `richtig` is not 0, 1, 2 or 3.                                                                                                                                                                                                            |
| `kursboard-datei „…“ … die Endung „.exe“ ist nicht erlaubt (erlaubt: .csv, .txt, .xlsx, .pdf, .json, .md)` | The download has a file type that is not allowed.                                                                                                                                                                                         |
| `… bindet etwas ein, auf dem Board läuft die Datei ohne Netz (<img src="https://…">)`                      | The interactive page loads something from outside. Make it self-contained.                                                                                                                                                                |
| `slide 2 (<folder>): …/folie.html does not exist`                                                          | `folie` in `board.json` names a folder without a slide. The message lists every problem of `board.json` at once.                                                                                                                          |
| `Kurs „<id>“ gibt es nicht: weder content-quellen/<id>/board.json …`                                       | The id after `--modul` is wrong, or `board.json` is missing.                                                                                                                                                                              |
| `data-video="…" in …`                                                                                      | The video file is missing, too large or not an MP4, the link is not YouTube or Google Drive, or the area is too small. The message says which.                                                                                            |
| `No browser found for rendering slides …`                                                                  | See "What you need on the machine".                                                                                                                                                                                                       |

If an import fails, the last version that worked stays in place and the output says so. Fix the cause and run the import again.

## Check the pack

```bash
npm run content:check -- mini
```

It checks the finished pack against the allowlist (elements, attributes, addresses, CSS, fonts, quiz and interactive files) and prints `mini: ok` or lists findings. One finding to know: fonts must lie in `public/fonts-ofl/<folder>/` as `.woff2` or `.woff`, otherwise the manifest check fails with a message about `schriften`.

## The loop

1. Write or change one slide.
2. Run the import for the course.
3. Fix every `Hinweis:` line, then look at the slide (see "Look at the result").
4. Fix what is wrong. Repeat from step 2.
5. When all slides are done, run `npm run content:check -- <id>` and the checklist below.
6. Show the course to the person with `npm start` (last section). To put it on a server that already runs, use `npm run push` (next section).

Work in small steps, a slide or two at a time. Look at every slide that holds a quiz, a video, a copy text or a download in the preview, because only the preview shows the interactive parts.

## Put it on a running server

Instead of committing the generated files and rebuilding the server, you can upload the built course to a server that already runs. This is the second way next to the build; both work side by side.

You need an API key with the rights "Read courses" (`read`) and "Write content" (`content:write`). A trainer creates it in the board under ☰ → "Settings …" → "Access keys for agents"; it is shown once. Put it into the environment variable `BOARDWALK_API_KEY` (never into an argument, never into a file in the repository):

```bash
BOARDWALK_API_KEY=bw_... npm run push -- --course mini --server https://board.example.org
```

- `--dir <folder>` is the built course folder; it defaults to `public/board-content/<course>/` (the output of the import). The trainer guide is taken from `server/board-content/<course>/leitfaden.json` when it exists.
- `--name "<display name>"` names the course when the command creates it.
- `--activate` makes the new version the current one. Without it the version is published but not used yet; the trainer activates it in the settings, section "Courses".
- `--rollback` makes the version before the current one current again.

The command creates the course if the server has no uploaded course of that id, uploads only the files whose hash differs from the draft on the server, deletes draft files that are not in the folder, and publishes. It prints the version, the preview address and any slides that disappear compared to the current version: notes, hidden-slide marks, quiz runs and text edits attached to those slides become orphaned, so keep the frame ids of slides that stay. If the server finds something wrong in a file it prints the file, the line, the rule and what is wrong, publishes nothing and exits with 1. Fix the slide in the source, run the import again and push again. Nothing is repaired on the server.

What changes where: the template and every **new** course board of that course use the current version; existing course boards keep their slides until a trainer presses "Update slides" in the panel "Course boards"; an open board shows the new version after a reload. If your course has the same id as a built-in one, the uploaded current version takes its place until someone clicks "Back to the built-in version". A server can switch uploading off (`BOARD_UPLOADS=off`); the command then says so.

## Look at the result

**Every slide as a picture.** `--pictures <folder>` makes the import write each slide at full size, as the board shows it:

```bash
./node_modules/.bin/tsx scripts/board-content/import.ts --modul mini --pictures /tmp/mini
```

Open `/tmp/mini/start-02-copy.png` and the others (images can be read like any file). Look at each one the way a participant in the last row would: can they read everything, is something cut off or crowded, is there an empty half? `overview-1.png` in the same folder shows twelve slides side by side. Use it to see whether they look like one course.

**The slide on the board.** Start the preview and open it:

```bash
npm run dev
```

Open `http://localhost:5173/?dev=1&modul=mini` (use your course id). `dev=1` skips the sign-in. You see the first slide. Press the right arrow to go to the next one, the left arrow to go back. If port 5173 is busy, start with `npm run dev -- --port 5180`. Vite allows one dev server per folder, so use the one that already runs, or add `--bypass-lock`.

In the preview you see the slides, the copy icon, the download card, the interactive area, videos and the quiz card, which runs for you alone. You do not see other people, saved notes or the trainer guide of a course with `guide: staff`. The trainer guide button is available when the guide is public.

## Checklist before you report back

- [ ] `board.json` has `name`, `order`, `guide` and one entry in `frames` per slide folder.
- [ ] Every `folie.html` has the size meta, `body { margin: 0; }` and relative links only.
- [ ] Every slide has `leitfaden.md`, or `"leitfaden": false` on its frame.
- [ ] The import exits with 0, prints no `Hinweis:` line, and the line `Treue` shows a maximum below the limit.
- [ ] `npm run content:check -- <id>` prints `<id>: ok`.
- [ ] You looked at every slide as a picture and nothing is cut off, overlapping or unreadable.
- [ ] Quiz slides, copy texts, downloads and interactive areas work in the preview.
- [ ] You went through the review in [`good-slides.md`](good-slides.md) and improved the two weakest slides.
- [ ] The trainer notes do not repeat the slide. They name the source and the licence of every picture that is not the person's own.
- [ ] You did not edit anything under `public/board-content/` or `server/board-content/` by hand, and you did not touch `content-quellen/demo/` or `tests/`.
- [ ] You gave the person the trainer link and the group link (see "Show the course to the person").

If the person keeps the course in Git, commit the course folder `content-quellen/<id>/` and the generated files `public/board-content/<id>/`, `server/board-content/<id>/` and the two `courses.json` files together. A server that is built from the clone serves exactly what is committed.

## What is not possible yet

- Uploading from the browser. Uploading is done with `npm run push`, see above; hosting is described in [`docs/self-hosting.md`](../self-hosting.md).
- An MCP server for creating boards. This guide is the way until then.
- Fonts that are not open licence: the content check accepts font files only in `public/fonts-ofl/`.
- Course sources outside this repository: they need an import adapter, which is not covered here.
- Several quiz answers, free-text answers, timed quizzes.

## Show the course to the person

This is the way to hand over a course. Finish in this order:

1. Run the import and read the summary.
2. Fix every `Hinweis:` line and import again.
3. Look at every slide as a picture (`--pictures`) and go through the review in [`good-slides.md`](good-slides.md).
4. Start the board and create the board for the group:

   ```bash
   npm start -- --course mini --group "Team" --background
   ```

   The command builds the app when needed, runs the whole board on one port (8400), creates the trainer and prints the links. The board is named after the course and the group ("Mini course · Team"), and the group sees this name. With `--background` the command ends as soon as the links are there and Boardwalk keeps running, also after your session; `npm start -- --stop` saves everything and stops it. Without `--background` it runs until Ctrl+C. `--name "Anna"` names the trainer on the first start, `--port <port>` chooses another port. If Boardwalk already runs, the same command creates the board in the running one, brings changed slides to the boards, prints the links and ends. While it runs, every new import reaches it: a new course can be used at once, and the boards of a changed course show the new slides. Links, notes and quiz results stay.

5. Look at the running board the way the trainer and the group will see it, and open the pictures:

   ```bash
   npm run look -- --course mini --group "Team" --to reports/look
   ```

   (Git ignores `reports/`.) It writes `trainer.png`, `phone.png` and one `guest-….png` per slide, for a slide with an exercise also `guest-…-open.png` with the exercise running. It joins under the name "Preview" and changes nothing on the board.

6. Hand over both links in plain words. The trainer's link opens the board of this group directly, so copy it completely. For example:

   - "This link is yours as the trainer. Open it on this computer and keep it to yourself: `http://localhost:8400/auth/invite?token=…&next=…`"
   - "Send this link to your group. They type their name and join, without an account: `http://192.168.…:8400/g/…`"

   Tell the person that the group link works for people in the same network (for example the same Wi-Fi) and only while Boardwalk is running, and what to say to you to start it again after a restart of the computer ("Start my board again and give me the links"). Mention that more ideas with prompts are in the board's menu ☰ under "Ideas and prompts".

People outside the network need `npm start -- --share`. It opens a tunnel through Cloudflare with the free program `cloudflared`, and then anyone who has a group link can join from anywhere. Ask the person before you use it, and tell them what it is: made for a single workshop, because Cloudflare offers these tunnels for testing and without an uptime guarantee ([quick tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)), and the board on their computer can be reached from the internet until it is stopped. Offer to stop it after the workshop (`npm start -- --stop`). For a course that lasts longer and for a board that is always on, see [`docs/self-hosting.md`](../self-hosting.md).
