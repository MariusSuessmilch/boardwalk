# Good slides: language, pictures, design

Read this before you write the first slide of a course, and go through [the review](#the-review-before-you-report-back) before you tell the person that the course is ready. It is also the answer when the person says "check my slides", "make it look better" or "this sounds like AI".

The import finds a part of the mistakes by itself and prints them as `Hinweis:` lines: text that is small, pale, on top of other text or close to the edge, card headings that are not in line, too many words, blurry or stretched pictures, long dashes, placeholders and a few empty phrases. It cannot tell whether a sentence says something or whether a picture helps. That is your job.

## Language

Write the way a person who knows the subject explains it to the group: whole sentences in which somebody does something.

- **The title says what the slide shows.** Someone who reads only the titles should know what the course is about.
- **Every sentence carries a piece of information.** Cross it out. If nothing is missing afterwards, leave it out.
- **Be concrete.** Name the number, the tool, the example from the person's field. "Feed it once a week" is better than "Feed it regularly".
- **Use one word for one thing**, on the slides, in the quiz and in the trainer notes. Use the words of the group and explain a technical term where it first appears.
- **Address the group in one way** throughout the course. Write in the language of the course with its own letters, quotation marks and number format (ä, ö, ü and ß in German).
- **Write only what you know.** Facts come from the person or from a source you have read. Ask or mark what you are not sure of.

These patterns tell readers that a machine wrote the text. One of them is no problem, several on a slide are:

- a slogan as a title, often with a colon: "Feedback: the breakfast of champions"
- a question as an opener: "Ever wondered why bread rises?"
- "not just X, but Y", and groups of three that are there for the rhythm
- a closing line that repeats the slide in other words
- words that praise and say nothing: powerful, seamless, essential, key, journey, unlock
- long dashes in the middle of a sentence

| Weak                                                           | Better                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------- |
| The Secret Behind Great Sourdough                              | A starter is flour, water and time                       |
| Time management                                                | Do the hardest task before lunch                         |
| Unlock the full potential of your meetings                     | A meeting ends with a name and a date for every task     |
| Effective communication is essential in every organisation.    | Leave it out                                             |
| It's not just about listening, it's about truly understanding. | Repeat in your own words what the other person has said. |

**Trainer notes** say what the slide does not: what to tell, what to ask, how long it takes, which answers usually come.

## Pictures

First decide whether the slide needs one. A picture earns its place when it shows something that words explain badly. A large number or one clear sentence is better than a photo that only decorates.

| The slide is about                                    | Use                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- |
| a process, a comparison, a timeline, numbers          | a diagram that you draw as inline SVG                                                 |
| a real thing: food, a tool, a room, a plant, a person | a photo                                                                               |
| software                                              | a screenshot, cut to the part that matters                                            |
| an abstract idea such as trust or change              | no picture, or a diagram of how it works. No handshakes, light bulbs or jigsaw pieces |

**Do not draw real things out of shapes.** A loaf of bread, a face or a machine made of circles and paths looks like clip art and makes the whole course look cheap.

### Where a photo comes from

1. **From the person.** Ask for it first. A phone photo of the real thing is better than any stock photo.
2. **A free photo**, for example from Wikimedia Commons, Unsplash or Pexels. Read the licence of the picture. Show the person what you found and ask before you download it. Write the source and the licence into the trainer notes, and onto the slide when the licence asks for it.
3. **A generated picture**, if you have a tool for it. Describe one real subject, the light, the background, the distance and the format, and use the same light and background for all pictures of a course. Let it write no text into the picture. Then look closely at hands, tools, numbers of things and anything that has to be correct. Do not generate real people, or things that the group must recognise exactly, such as a machine part or a mushroom. Tell the person which pictures are generated.

If you can get none of these, build the slide without a photo and say which photo would help.

### Size and crop

A picture needs twice as many pixels as it takes up on the slide, because laptops have sharp screens. Larger files are fine, the import shrinks them.

| Place on a 1600 × 900 slide | Pixels of the file |
| --------------------------- | ------------------ |
| whole slide                 | 3200 × 1800        |
| half of the slide           | 1600 × 1800        |
| a card, 480 px wide         | 960 wide           |

- `object-fit: cover` fills an area without stretching. Check that the subject is still in view, otherwise set `object-position`.
- Let a photo run to the edge of the slide, or give all photos of the course the same corners.
- Put no text on a busy part of a photo.
- `alt` says in one sentence what the picture shows.

### Diagrams

- Labels have at least 22 px, lines 3 to 4 px. Everything stands on common lines, with the same corners and gaps.
- An arrow starts and ends at what it connects. No line runs through a label.
- Seven boxes are the limit. Show more on a second slide.
- One element has the accent colour, the one you talk about.

## Design

- **One thing is the largest.** The eye should know where to start. Title 60 to 110 px, lead 34 to 40, text 26 to 32, captions 22, and no more than four sizes on one slide.
- **Everything starts at the same left edge**, with the same margins and the title in the same place on every slide. Cards side by side have their headings at the same height.
- **One accent colour**, for what matters most on the slide. The rest is dark text, grey and white. Text needs a contrast of 4.5 to 1.
- **Empty space is fine, a leftover is not.** When half of the slide is empty, make the content larger. Do not add decoration.
- **Change the layout.** A course in which every slide has three cards is tiring. Use a large statement, a photo on one half, a diagram, a table, an area for notes, a quiz.
- **Leave out what comes from templates:** gradients, glows and heavy shadows, a coloured bar at the side of a card, emoji as icons, an icon above every heading, small uppercase labels above every title, numbers on cards that have no order.

## The review before you report back

Fix all `Hinweis:` lines first. Then write the pictures of the course and look at them:

```bash
./node_modules/.bin/tsx scripts/board-content/import.ts --modul <id> --pictures <folder>
```

If you can start a second agent, let it do this review with nothing but the pictures and this page. It sees what you have got used to.

1. **All slides side by side** (`overview-1.png`, twelve on a sheet). Do they look like one course? Is the title always in the same place? Do more than two slides in a row have the same layout?
2. **Each slide in full size.** Is it clear after three seconds what it is about? Can someone in the last row read the smallest text? Is anything crowded, crooked or cut off?
3. **Each text, read aloud.** Would the person say it like this to the group? Which sentence can go?
4. **Each picture.** Does it show what the text says? Is it sharp? Would the slide lose anything without it?
5. **Each fact and each quiz answer.** Where does it come from?

Fix what you find. Then improve the two weakest slides, also when nothing on them is wrong. Import and look once more. Two rounds are enough.
