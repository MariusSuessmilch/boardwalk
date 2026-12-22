# Quiz on a slide

The quiz is a component of the board. You put it into a slide, and it looks the same in every course and in every slide format. You do not need to know the board code. You need a question file and one place in the slide.

The example question file and the trainer guide block in this guide are German because our courses are German. The board interface is English by default and can be switched to German, the labels quoted here are the English ones.

## What the quiz is for and what it is not for

The quiz is for short knowledge questions at the end of a section or day, when everyone answers at the same time and the course lead then discusses the answers. Every question has four answers, exactly one of them is correct. The course lead controls the flow, the participants answer individually on their own device.

It is not for estimation questions, questions with several correct answers, orderings, free text, time limits or an evaluation outside the board. These do not exist and are not planned.

## Writing questions

The rules about wording (informal address with „Du“, real umlauts, no dashes) apply to German course content, which is what these quizzes contain.

- A file has 1 to 20 questions. Every question has exactly four answers and exactly one correct one.
- A question tests one idea. If you need „und“ (and) in the question, it is two questions.
- The wrong answers are plausible. Whoever paid attention recognises the correct one, whoever guessed does not. No joke answers, no „Alle genannten“ (all of the above).
- The four answers differ from each other.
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

## Putting the quiz into a slide

In `folie.html` an element with `data-quiz` marks the area of the quiz. Leave it empty:

```html
<section data-quiz="quiz.json"></section>
```

The import draws the start picture of the quiz into it, in German if `<html lang>` starts with `de`, else in English. This picture is what the print view shows, and what you see before the card has loaded. The area has a fixed size: 1080 × 746 px on a 1600 slide, 1296 × 895 px on a 1920 slide. Plan the slide around this space, best as a slide of its own.

Two things must be right in the slide:

- **Slide size:** `<meta name="folie-mass" content="1600x900">` (or `1920x1080`) is in the head.
- **Colour:** the slide sets `--module-accent` (accent colour) and `--module-accent-dark` (dark variant for text) in `:root`. The picture and the card read them from there. A course can define both in a stylesheet that its slides share; a slide without these values sets them itself in the slide's `<style>`. If they are missing entirely, the quiz uses a neutral dark grey.

You only need the block by hand when you want to place or change the picture yourself. Then generate it from the question file and put it into the slide unchanged:

```bash
./node_modules/.bin/tsx scripts/board-content/quiz-standbild.ts <slide-folder>/quiz.json --folie 1600x900 --sprache en
```

`--folie` is the format of your slide: `1600x900` (default) or `1920x1080`. `--sprache` is the language of the texts in the picture: `en` (default) or `de`. The command prints the block to standard output. It begins with `<section data-quiz="quiz.json" style="…">` and ends with `</section>`. If the question file is faulty, the command names file, question and field and exits with return value 1.

### In a slide of a course source

Put `quiz.json` into the slide's folder, for example `<course source>/<group>/20-quiz/`, and put the area into its `folie.html`. Then the board imports the slide like any other: `./node_modules/.bin/tsx scripts/board-content/import.ts --modul <modul> [--quelle <source>]`.

### In a local slide (`content-lokal/`)

Create a folder `content-lokal/<modul>/<name>/` with `folie.html`, `lokal.json` (title, group, position and size on the board) and `quiz.json`. Everything in the slide is inline, there are no linked files. The quiz slide of the test course (`tests/content/sample/`) is an example. Then you rebuild only the local slides: `./node_modules/.bin/tsx scripts/board-content/import.ts --modul <modul> --nur-lokal`.

## Import and checks

The import aborts with a clear message if:

- the question file is wrong (count, length, dash, `richtig` not 0 to 3, duplicate answers);
- the area does not fit: the ratio of width to height must be between 1.40 and 1.50, and the width at least 60 % of the slide width. The message names target and actual value. With the generated block it always fits;
- the area has its own content and this content does not match the question file. This happens if you placed a block by hand and then changed the title or the number of questions. The message is German and starts with „Standbild passt nicht zur Fragedatei“ (still image does not match the question file). Empty the element with `data-quiz` and remove its `style`, then the import draws the picture itself;
- the area contains a link, an interactive area or a copy text (the card covers them).

The fidelity check of the slide (at most 0.5 % deviation) applies as usual. After every change of `quiz.json` you import again.

## What the course lead and participants see

- **Course lead:** the card with "Start quiz" lies on the slide. Then, for each question, "Show answer" and "Next question" follow, at the end "End quiz". A counter shows how many have already answered. "Show names" shows who answered and what; "Reset" starts over from the beginning after a confirmation prompt. The course lead does not play along in a course board. In the template, trainers and freelancers can answer as a try-out; the card then says "Trial run in the template. Course boards start without these answers." A course board created from the template always starts with every quiz not started and without answers.
- **Local preview** (`/?dev=1`, no sync server): the card runs the quiz for one person in memory, with all buttons (start, answer, show answer, next, end, reset). The line reads "Local preview. Answers stay in this browser tab only." Nothing is stored or synced.
- **Participants** (guests via group link too): they see the question and tap an answer. Until the answer is shown they can change their choice. Then they see the correct answer, the explanation and how the group answered, but no names and no individual answers of others. At the end they see their own result.
- **Phones** (narrow or low windows): the quiz opens by itself with every question, over the whole window and in readable size. "Back to the board" closes it and leaves a small pill at the top with "Answer" or "Open", and the next question opens it again. The result comes at the end to everyone who took part.
- Long texts are shown in a smaller size, in steps, so that the card with its buttons stays inside its area.
- On other slides, while a quiz is running, a notice "Quiz running: question n of m" with "Go to slide" appears.

The colours of the card come from the slide: stripes, dots and bars in the accent colour, text in the dark variant if it is easily readable on white (contrast at least 3), otherwise in dark grey. "Correct" is always green with a check mark, "wrong" always red with a cross, so nobody has to tell them apart by colour alone.

## Text block for the trainer guide

You can take this paragraph into the slide's trainer guide and adapt it (it is a German template for German courses, with the labels of the German interface):

> **Quiz durchführen.** (1) Prüfe vorher, dass alle auf dieser Folie sind. Wer eine andere Folie offen hat, sieht oben einen Hinweis mit „Zur Folie“. (2) Starte mit „Quiz starten“. Die Teilnehmenden tippen ihre Antwort an und können sie bis zur Auflösung ändern. (3) Warte, bis der Zähler „alle haben geantwortet“ zeigt, oder löse früher auf. (4) Mit „Auflösen“ siehst Du die Verteilung der Antworten. Lies die Begründung vor und frage nach, wer anders gedacht hat. (5) „Nächste Frage“ geht weiter, nach der letzten Frage beendest Du das Quiz mit „Quiz beenden“, jede Person sieht ihr Ergebnis. Teilst Du Deinen Bildschirm, lass „Namen zeigen“ ausgeschaltet, sonst sehen alle, wer was geantwortet hat. „Zurücksetzen“ löscht alle Antworten und beginnt von vorn, zum Beispiel vor einer neuen Gruppe.

## Limits

- The correct answer is in the question file, and that is a publicly retrievable file on the server. Anyone who knows the address can read the solution. The quiz is meant for learning checks, not for graded exams.
- The course lead (trainer and freelancer) does not play along in a course board and does not count in the results. While a question is open, the card tells them so and shows the answers without button frames. Only in the template do they answer, as a try-out.
- The print view shows only the still image, no card and no results.
- The run is stored per board on the server (with names and answers) and stays until the course lead resets it or the board is reset.
- The still image and the card read the accent colour of the slide. If the dark variant is too light for text (contrast below 3), the card shows the header line in dark grey and the still image in the dark variant. When the card loads, this one line then changes colour.
- Several quiz areas per slide are technically possible, the example slide has one.
