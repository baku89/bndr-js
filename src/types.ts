import {Observable, OperatorFunction} from 'rxjs'

export type Glyph = {type: 'iconify'; icon: string} | string
export type Glyphs = Glyph[]

/**
 * An Observable created directly from a source of this library carries a sequence of
 * glyphs (iconify references and/or text literals) describing the input
 * visually. Once piped through any other operator, the glyph is dropped
 * and the result is a plain Observable.
 */
export type GlyphedObservable<T> = Observable<T> & {readonly glyph: Glyphs}

export function withGlyph<T>(
	source: Observable<T>,
	glyph: Glyphs
): GlyphedObservable<T> {
	// Configurable, so that what already carries a glyph can be given another.
	Object.defineProperty(source, 'glyph', {
		value: glyph,
		enumerable: true,
		writable: false,
		configurable: true,
	})
	return source as GlyphedObservable<T>
}

/** The glyphs a source carries, if it carries any. */
export function glyphOf(source: Observable<unknown>): Glyphs | undefined {
	return (source as Partial<GlyphedObservable<unknown>>).glyph
}

/**
 * Wraps an operator so that, if the source is a {@link GlyphedObservable}, the
 * resulting stream keeps the same glyph. Arbitrary RxJS operators drop the
 * glyph; the input-specific operators here describe the *same* input as their
 * source (a button press, a held key), so the glyph should survive.
 */
export function preserveGlyph<T, R>(
	op: OperatorFunction<T, R>
): OperatorFunction<T, R> {
	return (source: Observable<T>) => {
		const result = op(source)
		const glyph = glyphOf(source)
		return glyph ? withGlyph(result, glyph) : result
	}
}
