import {
	combineLatest as rxCombineLatest,
	merge as rxMerge,
	Observable,
} from 'rxjs'

import {GlyphedObservable, glyphOf, Glyphs, withGlyph} from '../types.js'

function mergeGlyphs(
	sources: readonly Observable<unknown>[],
	separator = ', '
): Glyphs {
	return sources
		.map(glyphOf)
		.filter((v): v is Glyphs => !!v)
		.reduce<Glyphs>(
			(seq, glyph) => (seq.length === 0 ? glyph : [...seq, separator, ...glyph]),
			[]
		)
}

/**
 * Glyph-preserving wrapper around RxJS `merge`. Joins each source's glyph
 * sequence with `, ` separators.
 */
export function merge<T>(...sources: Observable<T>[]): GlyphedObservable<T> {
	if (sources.length === 0) throw new Error('Zero-length sources')
	return withGlyph(rxMerge(...sources), mergeGlyphs(sources))
}

type UnwrapObs<T> = T extends Observable<infer U> ? U : never
type UnwrapAll<T> = {[K in keyof T]: UnwrapObs<T[K]>}

/**
 * Glyph-preserving wrapper around RxJS `combineLatest`. Takes an array of
 * sources and emits a tuple of their latest values, with glyphs joined.
 */
export function combineLatest<const T extends readonly Observable<unknown>[]>(
	sources: readonly [...T]
): GlyphedObservable<UnwrapAll<T>> {
	const obs = rxCombineLatest(sources) as Observable<UnwrapAll<T>>
	return withGlyph(obs, mergeGlyphs(sources))
}

/**
 * Emits `true` when the given held-state emitters become truthy in sequence
 * from first to last. Useful for chord-like input combos that the simple
 * `shortcut` helper can't express. Sources must be held-state booleans —
 * one-shot bangs (`Observable<void>`) don't make sense here.
 */
export function cascade(
	...sources: Observable<boolean>[]
): GlyphedObservable<boolean> {
	const obs = new Observable<boolean>(sub => {
		const values = sources.map(() => false)
		let prevIdx = -1
		let idx = -1

		const subs = sources.map((s, i) =>
			s.subscribe(v => {
				values[i] = v

				if (v) {
					if (idx === i - 1) idx = i
				} else if (idx === i) {
					idx = values.findIndex(x => x)
				}

				if (prevIdx < idx && idx === sources.length - 1) {
					sub.next(true)
				} else if (idx < prevIdx && idx < sources.length - 1) {
					sub.next(false)
				}

				prevIdx = idx
			})
		)

		return () => subs.forEach(s => s.unsubscribe())
	})
	return withGlyph(obs, mergeGlyphs(sources))
}

/**
 * Bangs when the given sources have fired one after another, from first to
 * last, with nothing else of them in between: keys pressed in turn, as `g`
 * then `g`, or a code entered on a gamepad. Firing out of turn starts over
 * (from the second, if it was the first that fired). Sources are events
 * (bangs) rather than held states: for those, see {@link cascade}.
 *
 * @param sources  What fires, in the order it has to.
 * @param withinMs How long there may be between one and the next. Unlimited by default.
 */
export function sequence(
	sources: readonly Observable<unknown>[],
	withinMs = Infinity
): GlyphedObservable<void> {
	if (sources.length === 0) throw new Error('Zero-length sources')
	const obs = new Observable<void>(sub => {
		let next = 0
		let last = -Infinity

		const fired = (source: Observable<unknown>) => {
			const now = Date.now()
			const inTime = next === 0 || now - last <= withinMs
			if (inTime && sources[next] === source) {
				next++
			} else {
				// Out of turn, or too late: it starts over, with this one if
				// it is what the sequence starts with.
				next = sources[0] === source ? 1 : 0
			}
			last = now
			if (next === sources.length) {
				next = 0
				sub.next()
			}
		}

		// The same source can be at several places, as `g` then `g`: it is
		// listened to once, and taken as the place that is waited for.
		const subs = [...new Set(sources)].map(source =>
			source.subscribe({
				next: () => fired(source),
				error: err => sub.error(err),
			})
		)

		return () => subs.forEach(s => s.unsubscribe())
	})
	return withGlyph(obs, mergeGlyphs(sources, ' → '))
}
