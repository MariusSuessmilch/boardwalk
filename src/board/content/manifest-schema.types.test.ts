/**
 * Type-level test: the zod schema of the content checks (server/content/manifest-schema.ts, which must not import from
 * src/) and `BoardContentManifest` (types.ts) describe the same shape. `tsc -p tsconfig.app.json` checks this file.
 */
import { describe, expectTypeOf, it } from 'vitest'
import type {
	createManifestSchema,
	PackFrame,
	PackManifest,
} from '../../../server/content/manifest-schema'
import type { BoardContentManifest, ContentFrame } from './types'

describe('manifest schema and BoardContentManifest agree', () => {
	it('every manifest of the app is valid for the schema', () => {
		expectTypeOf<BoardContentManifest>().toExtend<PackManifest>()
		expectTypeOf<ContentFrame>().toExtend<PackFrame>()
	})

	it('has the same keys, apart from the documented optional additions', () => {
		expectTypeOf<keyof BoardContentManifest>().toEqualTypeOf<
			Exclude<keyof PackManifest, 'gruppen'>
		>()
		expectTypeOf<keyof ContentFrame>().toEqualTypeOf<keyof PackFrame>()
	})

	it('the schema output is what the app reads, apart from the optional fields it adds', () => {
		expectTypeOf<PackFrame['slide']>().toEqualTypeOf<ContentFrame['slide']>()
		expectTypeOf<PackFrame['quiz']>().toEqualTypeOf<ContentFrame['quiz']>()
		expectTypeOf<PackFrame['interaktiv']>().toEqualTypeOf<ContentFrame['interaktiv']>()
		expectTypeOf<PackFrame['kopiertexte']>().toEqualTypeOf<ContentFrame['kopiertexte']>()
		expectTypeOf<ReturnType<typeof createManifestSchema>>().not.toBeAny()
	})
})
