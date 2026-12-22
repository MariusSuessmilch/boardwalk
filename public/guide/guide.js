// The guide works without this file. It adds: the form of the overview, fields inside a prompt, copying, and the arrow keys.
const live = document.createElement('p')
live.className = 'notice'
live.setAttribute('role', 'status')
document.body.append(live)

let timer
function tell(text) {
	live.textContent = text
	live.classList.add('is-on')
	clearTimeout(timer)
	timer = setTimeout(() => live.classList.remove('is-on'), 2600)
}

async function copy(text) {
	try {
		await navigator.clipboard.writeText(text)
	} catch {
		// Without https (the board in the local network) the clipboard needs the old way
		const field = document.createElement('textarea')
		field.value = text
		field.style.cssText = 'position:fixed;top:0;opacity:0'
		document.body.append(field)
		field.select()
		const done = document.execCommand('copy')
		field.remove()
		if (!done) return tell('Copying did not work. Select the text and copy it by hand.')
	}
	tell('Copied. Paste it into your agent.')
}

// The form of the overview: what is typed in a field appears in the prompt below it
for (const mark of document.querySelectorAll('[data-from]')) {
	const field = document.getElementById(mark.dataset.from)
	const example = field.value
	const show = () => {
		mark.textContent = field.value.trim().replace(/\s+/g, ' ').replace(/\.$/, '') || '…'
		// A long answer gets a second line
		field.style.height = 'auto'
		field.style.height = `${field.scrollHeight + 2}px`
	}
	field.addEventListener('input', show)
	field.addEventListener('focus', () => {
		mark.classList.add('is-edited')
		if (field.value === example) field.select()
	})
	field.addEventListener('blur', () => mark.classList.remove('is-edited'))
	field.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') event.preventDefault()
	})
	addEventListener('resize', show)
	document.fonts.ready.then(show)
}
for (const form of document.querySelectorAll('form')) {
	form.addEventListener('submit', (event) => event.preventDefault())
}

for (const blank of document.querySelectorAll('.blank')) {
	blank.contentEditable = 'plaintext-only'
	if (blank.contentEditable !== 'plaintext-only') blank.contentEditable = 'true'
	blank.setAttribute('role', 'textbox')
	blank.setAttribute('aria-label', 'Your words')
	blank.title = 'Click and write your own words'
	blank.spellcheck = false
	// The first click selects the example, so that typing replaces it
	blank.addEventListener('focus', () => {
		if (blank.dataset.own) return
		setTimeout(() => getSelection().selectAllChildren(blank))
	})
	blank.addEventListener('input', () => (blank.dataset.own = 'yes'))
	blank.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') event.preventDefault()
	})
}
for (const button of document.querySelectorAll('[data-copy]')) {
	button.addEventListener('click', () =>
		// A space typed at the end of a field arrives as a non-breaking one
		copy(button.previousElementSibling.textContent.replace(/\u00a0/g, ' ').trim()),
	)
}
for (const button of document.querySelectorAll('[data-say]')) {
	button.title = 'Copy'
	button.addEventListener('click', () => copy(button.textContent.trim()))
}
document.addEventListener('keydown', (event) => {
	if (event.target.closest('textarea, video, [contenteditable]')) return
	if (event.metaKey || event.ctrlKey || event.altKey) return
	const key = { ArrowLeft: 'left', ArrowRight: 'right' }[event.key]
	if (key) document.querySelector(`[data-key="${key}"]`)?.click()
})
