import {Observable, OperatorFunction} from 'rxjs'

import {preserveGlyph} from '../types.js'

/**
 * Emits the upstream value once it has stayed truthy for `waitMs`.
 * If the value goes falsy before the timeout, the timer is cancelled.
 * Preserves the source glyph.
 */
export function longPress<T>(waitMs: number): OperatorFunction<T, T> {
	return preserveGlyph(source =>
		new Observable<T>(sub => {
			let timer: ReturnType<typeof setTimeout> | undefined

			const inner = source.subscribe({
				next: value => {
					if (value) {
						if (!timer) {
							timer = setTimeout(() => {
								sub.next(value)
								timer = undefined
							}, waitMs)
						}
					} else if (timer) {
						clearTimeout(timer)
						timer = undefined
					}
				},
				error: err => sub.error(err),
				complete: () => sub.complete(),
			})

			return () => {
				inner.unsubscribe()
				if (timer) clearTimeout(timer)
			}
		})
	)
}

/**
 * Bangs while the upstream value is truthy: once as it becomes so, then,
 * after `delayMs`, every `intervalMs` until it is falsy again. It is what a
 * held key does to text, for anything that is held: a button that nudges a
 * value once when tapped and keeps nudging it when held. Preserves the
 * source glyph.
 *
 * @param intervalMs How long between bangs while held.
 * @param delayMs    How long it is held before it repeats. Defaults to `intervalMs`.
 */
export function autoRepeat<T>(
	intervalMs: number,
	delayMs: number = intervalMs
): OperatorFunction<T, void> {
	return preserveGlyph(source =>
		new Observable<void>(sub => {
			let timer: ReturnType<typeof setTimeout> | undefined
			let held = false

			const stop = () => {
				if (timer !== undefined) clearTimeout(timer)
				timer = undefined
			}
			const repeat = () => {
				sub.next()
				timer = setTimeout(repeat, Math.max(1, intervalMs))
			}

			const inner = source.subscribe({
				next: value => {
					const now = !!value
					if (now === held) return
					held = now
					stop()
					if (!held) return
					sub.next()
					timer = setTimeout(repeat, Math.max(1, delayMs))
				},
				error: err => sub.error(err),
				complete: () => {
					stop()
					sub.complete()
				},
			})

			return () => {
				inner.unsubscribe()
				stop()
			}
		})
	)
}

/**
 * Bangs when the upstream has emitted `count` times with no more than
 * `withinMs` between one and the next: a double press, with 2. A further
 * emission starts counting again, so three quick presses are one double
 * press and the start of another. Preserves the source glyph.
 *
 * Give it something that bangs once a press, as a shortcut does, or a held
 * state piped through `rising()`.
 */
export function multiPress<T>(
	count = 2,
	withinMs = 300
): OperatorFunction<T, void> {
	return preserveGlyph(source =>
		new Observable<void>(sub => {
			let pressed = 0
			let last = -Infinity

			return source.subscribe({
				next: () => {
					const now = Date.now()
					pressed = now - last <= withinMs ? pressed + 1 : 1
					last = now
					if (pressed >= count) {
						pressed = 0
						last = -Infinity
						sub.next()
					}
				},
				error: err => sub.error(err),
				complete: () => sub.complete(),
			})
		})
	)
}
