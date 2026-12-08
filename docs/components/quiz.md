# Quiz on a slide

The quiz is a component of the board. You put it into a slide, and it looks the same in every course and in every slide format. You do not need to know the board code. You need a question file, one command and one place in the slide.

The examples in this guide (question file, interface texts, trainer guide block) are German because our courses are German.

## What the quiz is for and what it is not for

The quiz is for short knowledge questions at the end of a section or day, when everyone answers at the same time and the course lead then discusses the answers. Every question has four answers, exactly one of them is correct. The course lead controls the flow, the participants answer individually on their own device.

It is not for estimation questions, questions with several correct answers, orderings, free text, time limits or an evaluation outside the board. These do not exist and are not planned.

## Writing questions

The rules about wording (informal address with „Du“, real umlauts, no dashes) apply to German course content, which is what these quizzes contain.

- A file has 1 to 20 questions. Every question has exactly four answers and exactly one correct one.
- A question tests one idea. If you need „und“ (and) in the question, it is two questions.
- The wrong answers are plausible. Whoever paid attention recognises the correct one, whoever guessed does not. No joke answers, no „Alle genannten“ (all of the above).
- The answers are about equally long. The correct answer is not conspicuously the longest.
- An answer has at most 90 characters, a question at most 200, the explanation at most 240, the title at most 80.
- The explanation is mandatory. It appears on the card after resolving and says why the correct answer is right, in one to two sentences.
- You write in the informal „Du“ form, with real umlauts and without dashes (neither the long dash nor the en dash with spaces). The import rejects them.
- Spread the correct answer over A to D. The order of the answers stays as you write it.

## The question file

The file is called `quiz.json` and sits in the slide's folder next to `folie.html`. It is at most 64 KB. Unknown keys are an error, so that typos stand out. `richtig` counts from 0: 0 is the first answer (A), 3 the fourth (D).

```json
{
	"titel": "n8n-Grundlagen aus Tag 1 und 2",
	"fragen": [
		{
			"frage": "Welcher Trigger startet einen Workflow jeden Morgen um acht?",
			"antworten": ["Manual Trigger", "Schedule Trigger", "Webhook", "Email Trigger"],
			"richtig": 1,
			"begruendung": "Der Schedule Trigger startet zu festgelegten Zeiten, ohne dass jemand etwas tun muss."
		},
		{
			"frage": "Welcher Baustein ist eine Action?",
			"antworten": ["Montag 9:00", "Neue E-Mail", "Nachricht in Slack posten", "Externes System"],
			"richtig": 2,
			"begruendung": "Eine Action ist das Y in „Wenn X passiert, dann Y“."
		}
	]
}
```

## Generating the still image and putting it into the slide

In the quiz area of the slide there is a still image. It is what the print view shows, and what you see before the card has loaded. You do not write it by hand but generate it from the question file:

```bash
./node_modules/.bin/tsx scripts/board-content/quiz-standbild.ts <ordner-der-folie>/quiz.json --folie 1600x900
```

`--folie` is the format of your slide: `1600x900` (default, the Boardwalk demo) or `1920x1080`. The command prints a block to standard output. It begins with `<section data-quiz="quiz.json" style="…">` and ends with `</section>`. If the question file is faulty, the command names file, question and field and exits with return value 1.

You put this block into the body of the slide. The block has a fixed size: 1080 × 746 px on a 1600 slide, 1296 × 895 px on a 1920 slide. Plan the slide around this space and put the block into a layout that leaves it its size (for example a column of a grid or a flex child with `flex: none`). The rest of the slide is yours.

Two things must be right in the slide:

- **Slide size:** `<meta name="folie-mass" content="1600x900">` (or `1920x1080`) is in the head. The still image is generated for this size.
- **Colour:** the slide sets `--module-accent` (accent colour) and `--module-accent-dark` (dark variant for text) in `:root`. The still image and the card read them from there. A course can define both in a stylesheet that its slides share; a slide without these values sets them itself in the slide's `<style>`. If they are missing entirely, the quiz uses a neutral dark grey.

### In a slide of a course source

Put `quiz.json` into the slide's folder, for example `<course source>/<group>/20-quiz/`, and put the block into its `folie.html`. Then the board imports the slide like any other: `./node_modules/.bin/tsx scripts/board-content/import.ts --modul <modul> [--quelle <source>]`.

### In a local slide (`content-lokal/`)

Create a folder `content-lokal/<modul>/<name>/` with `folie.html`, `lokal.json` (title, group, position and size on the board) and `quiz.json`. Everything in the slide is inline, there are no linked files. The quiz slide of the test course (`tests/content/sample/`) is an example. Then you rebuild only the local slides: `./node_modules/.bin/tsx scripts/board-content/import.ts --modul <modul> --nur-lokal`.

## Import and checks

The import aborts with a clear message if:

- the question file is wrong (count, length, dash, `richtig` not 0 to 3, duplicate answers);
- the area does not fit: the ratio of width to height must be between 1.40 and 1.50, and the width at least 60 % of the slide width. The message names target and actual value. With the generated block it always fits;
- the still image does not match the question file. This happens if you changed the title, the number of questions or the questions and did not regenerate the block, or if someone changed the block by hand. The message reads „Standbild passt nicht zur Fragedatei, mit quiz-standbild.ts neu erzeugen“ (still image does not match the question file, regenerate with quiz-standbild.ts). Regenerate the block and replace it in the slide;
- the area contains a link, an interactive area or a copy text (the card covers them).

The fidelity check of the slide (at most 0.5 % deviation) applies as usual. If you change only answer texts or explanations, the still image stays the same. If the title or the number of questions changes, you must regenerate the block.

## What the course lead and participants see

- **Course lead:** the card with „Quiz starten“ (start quiz) lies on the slide. Then, for each question, „Auflösen“ (resolve) and „Nächste Frage“ (next question) follow, at the end „Quiz beenden“ (end quiz). A counter shows how many have already answered. „Namen zeigen“ (show names) shows who answered and what; „Zurücksetzen“ (reset) starts over from the beginning after a confirmation prompt. The course lead does not play along in a course board. In the template, trainers and freelancers can answer as a try-out; the card then says „Probelauf in der Vorlage. Kurs-Boards starten ohne diese Antworten.“ A course board created from the template always starts with every quiz not started and without answers.
- **Local preview** (`/?dev=1`, no sync server): the card runs the quiz for one person in memory, with all buttons (start, answer, resolve, next, end, reset). The line reads „Lokale Vorschau. Antworten bleiben nur in diesem Browser-Tab.“ Nothing is stored or synced.
- **Participants** (guests via group link too): they see the question and tap an answer. Until the resolution they can change the answer. After resolving they see the correct answer, the explanation and how the group answered, but no names and no individual answers of others. At the end they see their own result.
- On other slides, while a quiz is running, a notice „Quiz läuft: Frage n von m“ (quiz running: question n of m) with „Zur Folie“ (to the slide) appears.

The colours of the card come from the slide: stripes, dots and bars in the accent colour, text in the dark variant if it is easily readable on white (contrast at least 3), otherwise in dark grey. „Richtig“ (correct) is always teal, „falsch“ (wrong) always pink.

## Text block for the trainer guide

You can take this paragraph into the slide's trainer guide and adapt it (it is a German template that authors copy, so it stays German):

> **Quiz durchführen.** (1) Prüfe vorher, dass alle auf dieser Folie sind. Wer eine andere Folie offen hat, sieht oben einen Hinweis mit „Zur Folie“. (2) Starte mit „Quiz starten“. Die Teilnehmenden tippen ihre Antwort an und können sie bis zur Auflösung ändern. (3) Warte, bis der Zähler „alle haben geantwortet“ zeigt, oder löse früher auf. (4) Mit „Auflösen“ siehst Du die Verteilung der Antworten. Lies die Begründung vor und frage nach, wer anders gedacht hat. (5) „Nächste Frage“ geht weiter, nach der letzten Frage beendest Du das Quiz mit „Quiz beenden“, jede Person sieht ihr Ergebnis. Teilst Du Deinen Bildschirm, lass „Namen zeigen“ ausgeschaltet, sonst sehen alle, wer was geantwortet hat. „Zurücksetzen“ löscht alle Antworten und beginnt von vorn, zum Beispiel vor einer neuen Gruppe.

## Limits

- The correct answer is in the question file, and that is a publicly retrievable file on the server. Anyone who knows the address can read the solution. The quiz is meant for learning checks, not for graded exams.
- The course lead (trainer and freelancer) does not play along in a course board and does not count in the results. Only in the template do they answer, as a try-out.
- The print view shows only the still image, no card and no results.
- The run is stored per board on the server (with names and answers) and stays until the course lead resets it or the board is reset.
- The still image and the card read the accent colour of the slide. If the dark variant is too light for text (contrast below 3), the card shows the header line in dark grey and the still image in the dark variant. When the card loads, this one line then changes colour.
- Several quiz areas per slide are technically possible, the example slide has one.
