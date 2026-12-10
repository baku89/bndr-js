import {OperatorFunction, pipe} from 'rxjs'
import {filter, map, scan, startWith} from 'rxjs/operators'

import {preserveGlyph} from '../types.js'

const NONE = Symbol('none')

/** Bangs when two values in a row are as `edge` says: the first only says where it starts. */
function edge<T>(
	is: (prev: T, curr: T) => boolean
): OperatorFunction<T, void> {
	return preserveGlyph(
		pipe(
			scan(
				(acc, curr) => ({prev: acc.curr, curr}),
				{prev: NONE, curr: NONE} as {prev: T | typeof NONE; curr: T | typeof NONE}
			),
			filter(({prev, curr}) => prev !== NONE && is(prev as T, curr as T)),
			map((): void => undefined)
		)
	)
}

/**
 * Bangs at the moment the upstream value transitions from falsy to truthy.
 * The first value only says how it stands, and is no transition: a state
 * that is already truthy when subscribed to (a key held while a component
 * that listens to it mounts) does not bang until it has gone falsy and come
 * back. Preserves the source glyph.
 */
export function rising<T>(): OperatorFunction<T, void> {
	return edge<T>((prev, curr) => !prev && !!curr)
}

/**
 * Bangs at the moment the upstream value transitions from truthy to falsy.
 * As with {@link rising}, the first value is no transition. Preserves the
 * source glyph.
 */
export function falling<T>(): OperatorFunction<T, void> {
	return edge<T>((prev, curr) => !!prev && !curr)
}

/**
 * Flips between `false` and `true` each time the upstream emits, starting
 * from `initial`, which each subscriber is told at once: a press that turns
 * something on, and the next that turns it off. Preserves the source glyph.
 */
export function toggle<T>(initial = false): OperatorFunction<T, boolean> {
	return preserveGlyph(
		pipe(
			scan(on => !on, initial),
			startWith(initial)
		)
	)
}
