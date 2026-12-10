import {mat2d, vec2} from 'linearly'
import {isEqual} from 'lodash-es'
import {defer, isObservable, Observable, share} from 'rxjs'
import {
	distinctUntilChanged,
	filter,
	map,
	scan,
	startWith,
} from 'rxjs/operators'

import {GlyphedObservable, withGlyph} from './types.js'
import {cancelEventBehavior, EventOptions, singleton} from './utils.js'

export type PointerTarget = Document | HTMLElement | SVGElement | string

/**
 * Where pointer events come from: an element (or a selector for one, looked
 * up when subscribed to), or a stream of pointer events itself, so that what
 * narrows one, as {@link pen} or {@link button} does, can be read from in turn:
 * `Pointer.position(Pointer.pen(el))` is where the pen is.
 */
export type PointerSource = PointerTarget | Observable<PointerEvent>

export type PointerButton =
	| number
	| 'primary'
	| 'secondary'
	| 'left'
	| 'middle'
	| 'right'

interface PressedOptions extends EventOptions {
	pointerCapture?: boolean
	/** Restrict to a specific mouse button (e.g. `'left'`, `'middle'`). */
	button?: PointerButton
}

interface PositionOptions extends EventOptions {
	coordinate?: 'client' | 'offset'
	/**
	 * The element `'offset'` coordinates are relative to. Defaults to the
	 * target, where that is an element.
	 */
	origin?: HTMLElement
}

interface DragOptions extends PressedOptions, PositionOptions {
	selector?: string
}

/**
 * Resolves a button name/index to its `PointerEvent.button` index, or returns
 * a predicate matching any button when `button` is undefined. The `primary`
 * name maps to `isPrimary` rather than a fixed index.
 */
function matchesButton(e: PointerEvent, button?: PointerButton): boolean {
	if (button === undefined) return true
	if (button === 'primary') return e.isPrimary
	const idx =
		typeof button === 'number' ? button : ButtonNameToIndex.get(button)
	return e.button === idx
}

export interface DragData {
	type: 'down' | 'drag' | 'up'
	start: vec2
	current: vec2
	delta: vec2
	event: PointerEvent
}

type WithPointerCountData =
	| {type: 'pointerdown' | 'pointermove'; events: PointerEvent[]}
	| {type: 'pointerup'}

export interface GestureTransformData {
	justStarted: boolean
	start: mat2d
	current: mat2d
	delta: mat2d
	points: [vec2, vec2]
}

const ButtonNameToIndex = new Map<string, number>([
	['secondary', 2],
	['left', 0],
	['middle', 1],
	['right', 2],
])

const GLYPH: GlyphedObservable<unknown>['glyph'] = [
	{type: 'iconify', icon: 'mdi:cursor-default'},
]

function resolveTarget(target: PointerTarget): Exclude<PointerTarget, string> {
	if (typeof target !== 'string') return target
	const dom = document.querySelector(target) as HTMLElement | null
	if (!dom) throw new Error(`Invalid selector: ${target}`)
	return dom
}

/** The element a source is, if it is one: looked up now, so call it when subscribed to. */
function domOf(source: PointerSource): Exclude<PointerTarget, string> | null {
	return isObservable(source) ? null : resolveTarget(source)
}

/** A place on the page, relative to `origin` where `'offset'` is asked for. */
function placeOf(
	e: PointerEvent,
	opts: PositionOptions | undefined,
	dom: Exclude<PointerTarget, string> | null
): vec2 {
	if (opts?.coordinate !== 'offset') return [e.clientX, e.clientY]
	const origin = opts.origin ?? dom
	if (!origin || !('getBoundingClientRect' in origin)) {
		return [e.clientX, e.clientY]
	}
	const {left, top} = origin.getBoundingClientRect()
	return [e.clientX - left, e.clientY - top]
}

/**
 * Keeps the pointer's events coming to what it went down on, wherever it
 * goes. A pointer that is no longer there (a synthetic event, one already
 * let go of) cannot be captured, which is no reason to end the drag.
 */
function capture(e: PointerEvent) {
	try {
		;(e.target as Partial<Element> | null)?.setPointerCapture?.(e.pointerId)
	} catch {
		// It is dragged all the same, as far as its events come here.
	}
}

function events(source: PointerSource = document): Observable<PointerEvent> {
	if (isObservable(source)) return source
	// A selector is looked up when subscribed to, not when asked for: what it
	// names may not be on the page yet.
	if (typeof source === 'string') return defer(() => eventsOf(resolveTarget(source)))
	return eventsOf(source)
}

function eventsOf(dom: Exclude<PointerTarget, string>): Observable<PointerEvent> {
	const eventCache = singleton(
		'pointer',
		() => new WeakMap<object, Observable<PointerEvent>>()
	)
	const cached = eventCache.get(dom)
	if (cached) return cached

	const stream = new Observable<PointerEvent>(sub => {
		const handler = (e: Event) => sub.next(e as PointerEvent)
		const types = [
			'pointermove',
			'pointerdown',
			'pointerup',
			'pointerleave',
			'pointercancel',
			'contextmenu',
		] as const
		types.forEach(t => dom.addEventListener(t, handler))
		return () => types.forEach(t => dom.removeEventListener(t, handler))
	}).pipe(share())

	eventCache.set(dom, stream)
	return stream
}

export function all(target: PointerSource = document) {
	return events(target)
}

/**
 * Emits `true` while the pointer is down, `false` otherwise. It is a state
 * rather than an event, so each subscriber is told `false` at once, on
 * subscribing: what it gates works from the start.
 */
export function pressed(
	target: PointerSource = document,
	opts?: PressedOptions
): GlyphedObservable<boolean> {
	const obs = events(target).pipe(
		filter(e => e.type !== 'pointermove'),
		map(e => {
			cancelEventBehavior(e, opts)

			if (e.type === 'contextmenu' && opts?.preventDefault) return null
			if (e.type === 'pointerdown') {
				if (!matchesButton(e, opts?.button)) return null
				if (opts?.pointerCapture) {
					;(e.target as HTMLElement).setPointerCapture(e.pointerId)
				}
				return true
			}
			return false
		}),
		filter((v): v is boolean => v !== null),
		startWith(false),
		distinctUntilChanged()
	)
	return withGlyph(obs, GLYPH)
}

export function position(
	target: PointerSource = document,
	opts?: PositionOptions
): GlyphedObservable<vec2> {
	const obs = defer(() => {
		const dom = domOf(target)
		return events(target).pipe(
			map(e => {
				cancelEventBehavior(e, opts)
				return placeOf(e, opts, dom)
			})
		)
	})
	return withGlyph(obs, GLYPH)
}

export function pressure(
	target: PointerSource = document
): GlyphedObservable<number> {
	const obs = events(target).pipe(
		map(e => e.pressure),
		distinctUntilChanged()
	)
	return withGlyph(obs, GLYPH)
}

export function twist(
	target: PointerSource = document
): GlyphedObservable<number> {
	const obs = events(target).pipe(
		map(e => e.twist),
		distinctUntilChanged()
	)
	return withGlyph(obs, GLYPH)
}

export function tilt(
	target: PointerSource = document
): GlyphedObservable<vec2> {
	const obs = events(target).pipe(
		map(e => [e.tiltX, e.tiltY] as vec2),
		distinctUntilChanged(isEqual)
	)
	return withGlyph(obs, GLYPH)
}

export function size(
	target: PointerSource = document
): GlyphedObservable<vec2> {
	const obs = events(target).pipe(
		map(e => [e.width, e.height] as vec2),
		distinctUntilChanged(isEqual)
	)
	return withGlyph(obs, GLYPH)
}

/**
 * How many pointers are down. A state, so each subscriber is told `0` at
 * once, and counts for itself from there.
 */
export function pointerCount(
	target: PointerSource = document
): GlyphedObservable<number> {
	const obs = defer(() => {
		const pointers = new Set<number>()
		return events(target).pipe(
			filter(e => e.type !== 'pointermove' && e.type !== 'contextmenu'),
			map(e => {
				if (e.type === 'pointerdown') pointers.add(e.pointerId)
				else pointers.delete(e.pointerId)
				return pointers.size
			}),
			startWith(0),
			distinctUntilChanged()
		)
	})
	return withGlyph(obs, GLYPH)
}

export function withPointerCount(
	count: number,
	target: PointerSource = document,
	opts?: EventOptions
): GlyphedObservable<WithPointerCountData> {
	// What is down is kept by each subscription, not by the stream: two that
	// listen at different times would otherwise count into the same map.
	const obs = defer(() => withPointerCountOf(count, target, opts))
	return withGlyph(obs, GLYPH)
}

function withPointerCountOf(
	count: number,
	target: PointerSource,
	opts?: EventOptions
): Observable<WithPointerCountData> {
	const pointers = new Map<number, PointerEvent>()
	let prev = 0

	return events(target).pipe(
		map((e): WithPointerCountData | null => {
			if (e.type === 'pointerdown' || e.type === 'pointermove') {
				pointers.set(e.pointerId, e)
			} else {
				pointers.delete(e.pointerId)
			}

			const wasExpected = prev === count
			const isExpected = pointers.size === count
			prev = pointers.size

			if (isExpected) {
				cancelEventBehavior(e, opts)
				return {
					type: wasExpected ? 'pointermove' : 'pointerdown',
					events: [...pointers.values()],
				}
			}
			return wasExpected ? {type: 'pointerup'} : null
		}),
		filter((v): v is WithPointerCountData => v !== null)
	)
}

export function drag(
	target: PointerSource = document,
	opts?: DragOptions
): GlyphedObservable<DragData> {
	// Whether it is dragging, and from where, is kept by each subscription.
	const obs = defer(() => dragOf(target, opts))
	return withGlyph(obs, GLYPH)
}

function dragOf(target: PointerSource, opts?: DragOptions): Observable<DragData> {
	const dom = domOf(target)
	let dragging = false
	let start = vec2.zero
	let prev = vec2.zero

	return events(target).pipe(
		map((e): DragData | null => {
			cancelEventBehavior(e, opts)

			if (opts?.selector) {
				const t = e.target as HTMLElement
				if (!t.matches(opts.selector)) return null
			}

			const current = placeOf(e, opts, dom)

			let type: DragData['type'] | undefined
			let delta = vec2.zero

			if (e.type === 'pointerdown') {
				if (!matchesButton(e, opts?.button)) return null
				if (opts?.pointerCapture ?? true) capture(e)
				type = 'down'
				start = current
				dragging = true
			} else if (e.type === 'pointermove') {
				if (!dragging || vec2.equals(prev, current)) return null
				type = 'drag'
				delta = vec2.sub(current, prev)
			} else if (
				e.type === 'pointerup' ||
				e.type === 'pointercancel' ||
				e.type === 'pointerleave' ||
				(e.type === 'contextmenu' && !opts?.preventDefault)
			) {
				if (!dragging) return null
				type = 'up'
				dragging = false
			}

			if (type === undefined) return null
			prev = current
			return {type, start, current, delta, event: e}
		}),
		filter((v): v is DragData => v !== null)
	)
}

export function down(
	target: PointerSource = document,
	opts?: EventOptions
): GlyphedObservable<void> {
	const obs = events(target).pipe(
		filter(e => e.type === 'pointerdown'),
		map((e): void => {
			cancelEventBehavior(e, opts)
		})
	)
	return withGlyph(obs, GLYPH)
}

export function up(
	target: PointerSource = document,
	opts?: EventOptions
): GlyphedObservable<void> {
	const obs = events(target).pipe(
		filter(e => /^pointer(up|cancel|leave)$/.test(e.type)),
		map((e): void => {
			cancelEventBehavior(e, opts)
		})
	)
	return withGlyph(obs, GLYPH)
}

export function button(
	name: number | 'primary' | 'secondary' | 'left' | 'middle' | 'right',
	target: PointerSource = document
): GlyphedObservable<PointerEvent> {
	const idx =
		typeof name === 'number' ? name : (ButtonNameToIndex.get(name) ?? 0)
	const obs = events(target).pipe(
		filter(e => {
			if (e.button === -1) return true
			if (name === 'primary') return e.isPrimary
			return e.button === idx
		})
	)
	return withGlyph(obs, GLYPH)
}

export function pointerType(
	type: 'mouse' | 'pen' | 'touch',
	target: PointerSource = document,
	opts?: EventOptions
): GlyphedObservable<PointerEvent> {
	const obs = events(target).pipe(
		filter(e => e.pointerType === type),
		map(e => {
			cancelEventBehavior(e, opts)
			return e
		})
	)
	return withGlyph(obs, GLYPH)
}

export const mouse = (target?: PointerSource) => pointerType('mouse', target)
export const pen = (target?: PointerSource) => pointerType('pen', target)
export const touch = (target?: PointerSource) => pointerType('touch', target)

export function scroll(
	target: PointerTarget = document,
	opts?: EventOptions
): GlyphedObservable<vec2> {
	const obs = new Observable<vec2>(sub => {
		const dom = resolveTarget(target)
		const handler = ((e: WheelEvent) => {
			cancelEventBehavior(e, opts)
			if (e.ctrlKey) return
			sub.next([e.deltaX, e.deltaY])
		}) as EventListener
		dom.addEventListener('wheel', handler, {passive: false})
		return () => dom.removeEventListener('wheel', handler)
	}).pipe(share())
	return withGlyph(obs, GLYPH)
}

export function pinch(
	target: PointerTarget = document,
	opts?: EventOptions
): GlyphedObservable<number> {
	const obs = new Observable<number>(sub => {
		const dom = resolveTarget(target)
		const handler = ((e: WheelEvent) => {
			cancelEventBehavior(e, opts)
			if (!e.ctrlKey) return
			sub.next(e.deltaY)
		}) as EventListener
		dom.addEventListener('wheel', handler, {passive: false})
		return () => dom.removeEventListener('wheel', handler)
	}).pipe(share())
	return withGlyph(obs, GLYPH)
}

export function gestureTransform(
	target: PointerSource = document,
	opts?: EventOptions
): GlyphedObservable<GestureTransformData> {
	const initial: GestureTransformData = {
		points: [vec2.zero, vec2.zero],
		justStarted: false,
		start: mat2d.identity,
		current: mat2d.identity,
		delta: mat2d.identity,
	}
	const obs = withPointerCount(2, target, opts).pipe(
		scan<WithPointerCountData, GestureTransformData | null>((state, e) => {
			if (e.type === 'pointerdown') {
				const points = e.events.map(ev => vec2.of(ev.clientX, ev.clientY)) as [
					vec2,
					vec2,
				]
				return {
					points,
					justStarted: true,
					start: mat2d.identity,
					current: mat2d.identity,
					delta: mat2d.identity,
				}
			}
			if (e.type === 'pointermove') {
				if (!state) return null
				const prevPoints = state.points
				const currentPoints = e.events.map(ev =>
					vec2.of(ev.clientX, ev.clientY)
				) as [vec2, vec2]
				const delta = mat2d.fromPoints(
					[prevPoints[0], currentPoints[0]],
					[prevPoints[1], currentPoints[1]]
				)
				// Two fingers on the same spot say nothing of how they moved:
				// wait for the next move rather than ending the stream.
				if (!delta) return state
				return {
					points: currentPoints,
					justStarted: false,
					start: state.start,
					current: mat2d.multiply(delta, state.current),
					delta,
				}
			}
			return null
		}, initial),
		filter((v): v is GestureTransformData => v !== null)
	)
	return withGlyph(obs, GLYPH)
}
