/**
 * Detent Dial (github.com/baku89/detent-dial), a haptic knob based on SmartKnob:
 * its angle, press and detent steps as streams, and a value whose feel the knob
 * plays while it is subscribed.
 *
 * Nothing here imports the Detent Dial library: pass its `DetentDial` (or anything
 * shaped like {@link Dial}) and its `params.*` bindings (shaped like
 * {@link DialBinding}).
 *
 * ```ts
 * import {DetentDial as Device, params, WebSerialTransport} from 'detent-dial'
 * import {DetentDial} from 'bndr-js'
 *
 * const device = new Device()
 * await device.connect(await WebSerialTransport.request())
 *
 * // While subscribed the knob feels like 11 detents, and the value follows it.
 * DetentDial.value(device, params.number({min: 0, max: 1, step: 0.1}), 0.5)
 *   .subscribe(v => (opacity = v))
 * ```
 */
import {defer, Observable, share} from 'rxjs'
import {distinctUntilChanged, filter, map} from 'rxjs/operators'

import {GlyphedObservable, Glyphs, withGlyph} from './types.js'

/** What the knob reports, many times a second (Detent Dial's `State`). */
export interface DialState {
	/** Angle of the value (rad, clockwise), clamped to the range. */
	angle: number
	/** Angle without the clamping: it goes on past a wall. */
	rawAngle: number
	/** rad/s */
	velocity: number
	/** How hard it is pressed: 1 is a calibrated press. */
	press: number
	/** Which detent it rests in. */
	index: number
	/** Bit 0: pressed. */
	flags: number
	/** Counts the presses (wraps at 256). */
	pressCount: number
	/** The `profileId` of the profile that made this state. */
	profileId: number
}

/** A feel the knob can play (Detent Dial's `Profile`). Only these fields are read here. */
export interface DialProfile {
	/** Angle given to where the knob is now; NaN keeps its angle. */
	initialAngle: number
	/** Echoed in every state. */
	profileId: number
}

/** A connected knob (Detent Dial's `DetentDial`). */
export interface Dial {
	on(event: 'state', listener: (state: DialState) => void): () => void
	setProfile(profile: never): Promise<unknown>
	/** The feel last acknowledged by the knob. */
	readonly wireProfile?: DialProfile | null
}

/** A parameter mapped to a feel (what Detent Dial's `params.number` and friends return). */
export interface DialBinding<T, P extends DialProfile = DialProfile> {
	profile: P
	/** The value for a state of the knob. */
	toValue(state: Pick<DialState, 'angle' | 'index'>): T
	/** The angle where the knob shows a value. */
	fromValue(value: T): number
}

const PRESSED = 1

const ICON: Glyphs = [{type: 'iconify', icon: 'mdi:knob'}]

const streams = new WeakMap<Dial, Observable<DialState>>()

/** Every state the knob reports. */
export function state(dial: Dial): GlyphedObservable<DialState> {
	let obs = streams.get(dial)
	if (!obs) {
		obs = new Observable<DialState>(sub =>
			dial.on('state', s => sub.next(s))
		).pipe(share())
		streams.set(dial, obs)
	}
	return withGlyph(obs, ICON)
}

/** The angle of the knob (rad, clockwise), each time it changes. */
export function angle(dial: Dial): GlyphedObservable<number> {
	return withGlyph(
		state(dial).pipe(
			map(s => s.angle),
			distinctUntilChanged()
		),
		ICON
	)
}

/** How fast it turns (rad/s, clockwise positive). */
export function velocity(dial: Dial): GlyphedObservable<number> {
	return withGlyph(
		state(dial).pipe(
			map(s => s.velocity),
			distinctUntilChanged()
		),
		ICON
	)
}

/** Whether the knob is pressed down. */
export function pressed(dial: Dial): GlyphedObservable<boolean> {
	return withGlyph(
		state(dial).pipe(
			map(s => (s.flags & PRESSED) !== 0),
			distinctUntilChanged()
		),
		[...ICON, 'press']
	)
}

/** Fires once for each press, as the knob counts it (none are lost between states). */
export function press(dial: Dial): GlyphedObservable<true> {
	const obs = new Observable<true>(sub => {
		let last: number | null = null
		return state(dial).subscribe(s => {
			if (last !== null)
				for (let n = (s.pressCount - last) & 0xff; n > 0; n--) sub.next(true)
			last = s.pressCount
		})
	})
	return withGlyph(obs, [...ICON, 'press'])
}

/** The detent the knob rests in, each time it moves to another one. */
export function index(dial: Dial): GlyphedObservable<number> {
	return withGlyph(
		state(dial).pipe(
			map(s => s.index),
			distinctUntilChanged()
		),
		ICON
	)
}

// Profile ids of the feels played by value(): the knob echoes them, so states made
// under an older feel are told apart. Shared by all dials (one byte on the wire).
let nextId = 0x80
const takeId = () => (nextId = nextId >= 0xff ? 0x80 : nextId + 1)

interface Held {
	/** Bindings subscribed now, newest last. */
	active: number
	/** The feel from before the first of them, played again when the last one ends. */
	before: DialProfile | null
	/** That replay, put off a moment: a switchMap ends one binding just before the next starts. */
	restore: ReturnType<typeof setTimeout> | null
}
const held = new WeakMap<Dial, Held>()

/**
 * A value of a parameter, set with the knob: while subscribed the knob plays the
 * binding's feel (the detents of a stepped number, the stops of a range, the
 * clicks of a list) and the value follows it. `initial` puts the knob at that
 * value first. When the last subscription ends, the knob gets back the feel it
 * had before, so switching between parameters (`switchMap`) leaves no feel
 * behind. If this page had sent no feel before, there is none to give back and
 * the last one stays.
 */
export function value<T>(
	dial: Dial,
	binding: DialBinding<T>,
	initial?: T
): GlyphedObservable<T> {
	const obs = defer(() => {
		const id = takeId()
		const h: Held = held.get(dial) ?? {active: 0, before: null, restore: null}
		if (h.restore) {
			clearTimeout(h.restore)
			h.restore = null
		} else if (h.active === 0) {
			h.before = dial.wireProfile ?? null
		}
		h.active++
		held.set(dial, h)

		const initialAngle =
			initial === undefined
				? binding.profile.initialAngle
				: binding.fromValue(initial)
		dial
			.setProfile({...binding.profile, initialAngle, profileId: id} as never)
			.catch(() => {})

		return new Observable<T>(sub => {
			const inner = state(dial)
				.pipe(
					filter(s => s.profileId === id),
					map(s => binding.toValue(s)),
					distinctUntilChanged()
				)
				.subscribe(sub)
			return () => {
				inner.unsubscribe()
				if (--h.active > 0) return
				h.restore = setTimeout(() => {
					h.restore = null
					// Where the knob is stays where it is.
					if (h.before)
						dial
							.setProfile({...h.before, initialAngle: NaN} as never)
							.catch(() => {})
					h.before = null
				})
			}
		})
	})
	return withGlyph(obs, [...ICON, 'value'])
}
