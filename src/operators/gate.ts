import {MonoTypeOperatorFunction, Observable} from 'rxjs'

import {preserveGlyph} from '../types.js'

/**
 * Lets the upstream through only while the latest value of `open` is truthy:
 * scrolling that pans unless a key is held, a drag that draws only with a
 * button down. Until `open` has said anything, it is as `initial` says, so
 * a gate that has not emitted yet does not hold everything back, as
 * `withLatestFrom` would. Preserves the source glyph.
 *
 * ```ts
 * // Pan with the wheel, unless Option is held (then it zooms).
 * Pointer.scroll(el).pipe(gate(Keyboard.pressed('option'), {invert: true}))
 * ```
 *
 * @param open    What says whether it is open. Its latest value is what counts.
 * @param options `initial`: whether it is open before `open` has emitted
 *                (default `false`, or `true` with `invert`, as nothing is held
 *                yet). `invert`: open while `open` is falsy instead.
 */
export function gate<T>(
	open: Observable<unknown>,
	options: {initial?: boolean; invert?: boolean} = {}
): MonoTypeOperatorFunction<T> {
	const invert = options.invert ?? false
	return preserveGlyph(source =>
		new Observable<T>(sub => {
			let isOpen = options.initial ?? invert

			// The gate first: a state that tells how it stands on subscribing
			// has done so by the time the first value comes through.
			const gateSub = open.subscribe({
				next: value => (isOpen = invert ? !value : !!value),
				error: err => sub.error(err),
			})
			const inner = source.subscribe({
				next: value => {
					if (isOpen) sub.next(value)
				},
				error: err => sub.error(err),
				complete: () => sub.complete(),
			})

			return () => {
				inner.unsubscribe()
				gateSub.unsubscribe()
			}
		})
	)
}
