import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		environment: 'node',
		setupFiles: ['src/test-kurs-index.ts'],
		// Node ab 25 bringt ein eigenes localStorage mit, das ohne Datei nicht arbeitet und das von jsdom verdeckt.
		// Der Schalter stellt es ab; Node 22 und 24 kennen ihn ebenfalls.
		poolOptions: {
			forks: { execArgv: ['--no-experimental-webstorage'] },
			threads: { execArgv: ['--no-experimental-webstorage'] },
		},
		include: [
			'{src,server}/**/*.{test,spec}.{ts,tsx}',
			'tests/**/*.{test,spec}.{ts,tsx}',
		],
		reporters: process.env.CI ? ['default', 'junit'] : ['default'],
		outputFile: { junit: 'reports/junit.xml' },
		coverage: {
			provider: 'v8',
			reporter: ['text', 'lcov'],
			thresholds: { lines: 1, statements: 1, functions: 1, branches: 1 },
		},
	},
})
