import { describe, expect, it } from 'vitest'
import { checkPackPath, checkPathCollisions } from '../../server/content/paths'

const rule = (p: string) => checkPackPath(p)?.rule

describe('pack paths', () => {
	it.each([
		['empty', '', 'path-empty'],
		['dot dot', '../x.png', 'path-dotdot'],
		['dot dot in the middle', 'assets/../x.png', 'path-dotdot'],
		['dot dot at the end', 'assets/..', 'path-dotdot'],
		['single dot', './x.png', 'path-leading-dot'],
		['single dot in the middle', 'assets/./x.png', 'path-leading-dot'],
		['leading dot file', 'assets/.hidden', 'path-leading-dot'],
		['leading dot directory', '.git/config', 'path-leading-dot'],
		['backslash', 'assets\\x.png', 'path-backslash'],
		['backslash traversal', '..\\x.png', 'path-backslash'],
		['NUL', 'assets/x\u0000.png', 'path-control-character'],
		['newline', 'assets/x\n.png', 'path-control-character'],
		['tab', 'assets/x\t.png', 'path-control-character'],
		['DEL', 'assets/x\u007f.png', 'path-control-character'],
		['C1 control', 'assets/x\u0085.png', 'path-control-character'],
		['bidi override', 'assets/x\u202e.png', 'path-control-character'],
		['zero width space', 'assets/x\u200b.png', 'path-control-character'],
		['encoded slash lower case', 'assets%2fx.png', 'path-encoded-slash'],
		['encoded slash upper case', 'assets%2Fx.png', 'path-encoded-slash'],
		['encoded backslash', 'assets%5cx.png', 'path-encoded-slash'],
		['encoded backslash upper case', 'assets%5Cx.png', 'path-encoded-slash'],
		['encoded dot', '%2e%2e/x.png', 'path-encoded-dot'],
		['encoded dot upper case', 'assets/%2E%2E/x.png', 'path-encoded-dot'],
		['encoded NUL', 'assets/x%00.png', 'path-control-character'],
		['leading slash', '/assets/x.png', 'path-leading-slash'],
		['double slash', 'assets//x.png', 'path-empty-segment'],
		['trailing slash', 'assets/', 'path-empty-segment'],
		['too long', 'a/'.repeat(100) + 'x.png', 'path-too-long'],
		['too long single name', 'x'.repeat(201), 'path-too-long'],
		['question mark', 'assets/x.png?y=1', 'path-character-invalid'],
		['hash', 'assets/x.png#y', 'path-character-invalid'],
		['quote', 'assets/x".png', 'path-character-invalid'],
		['angle bracket', 'assets/x<.png', 'path-character-invalid'],
		['drive letter colon', 'C:/x.png', 'path-character-invalid'],
		['unpaired surrogate', 'assets/x\ud800.png', 'path-character-invalid'],
		['windows reserved name', 'assets/CON.png', 'path-reserved-name'],
		['trailing dot', 'assets/x.', 'path-reserved-name'],
		['trailing space', 'assets/x.png ', 'path-reserved-name'],
	])('rejects %s', (_name, path, expected) => {
		expect(rule(path)).toBe(expected)
	})

	it.each([
		'manifest.json',
		'slides/tag01-05-checkin.html',
		'assets/bilder/n8n/flow-logic-aggregate.webp',
		'assets/logos/OpenAI_logo.svg',
		'docs/tag01-05-checkin-1.txt',
		'assets/Über uns.png',
		'a/b/c/d/e.png',
		'x'.repeat(200),
	])('accepts %s', (path) => {
		expect(rule(path)).toBeUndefined()
	})

	it('detects two paths that differ only in case', () => {
		const f = checkPathCollisions(['assets/A.png', 'assets/a.png', 'assets/b.png'])
		expect(f.map((x) => x.rule)).toEqual(['path-case-collision'])
		expect(f[0].detail).toContain('assets/a.png')
	})

	it('detects two paths that differ only in unicode normalisation', () => {
		const f = checkPathCollisions(['assets/\u00fc.png', 'assets/u\u0308.png'])
		expect(f.map((x) => x.rule)).toEqual(['path-case-collision'])
	})

	it('does not report distinct paths', () => {
		expect(checkPathCollisions(['a/b.png', 'a/c.png', 'b/b.png'])).toEqual([])
	})

	it('detects a file that is also used as a directory', () => {
		const f = checkPathCollisions(['assets/a', 'assets/a/b.png'])
		expect(f.map((x) => x.rule)).toEqual(['path-file-directory-collision'])
	})
})
