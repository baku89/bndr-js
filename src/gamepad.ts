import Case from 'case'
import {scalar, vec2} from 'linearly'
import {isEqual} from 'lodash-es'
import {defer, Observable, share} from 'rxjs'
import {distinctUntilChanged, filter, map, startWith} from 'rxjs/operators'

import {GlyphedObservable, withGlyph} from './types.js'
import {singleton} from './utils.js'

export type ButtonName =
	| number
	| 'b'
	| 'a'
	| 'x'
	| 'y'
	| 'l'
	| 'r'
	| 'zl'
	| 'zr'
	| 'select'
	| 'start'
	| 'stick-left'
	| 'stick-right'
	| 'up'
	| 'down'
	| 'left'
	| 'right'
	| 'home'
	| 'lsl'
	| 'lsr'
	| 'rsl'
	| 'rsr'
	| '+'
	| '-'
	| 'capture'
	| 'triangle'
	| 'circle'
	| 'square'
	| 'l1'
	| 'l2'
	| 'r1'
	| 'r2'
	| 'create'
	| 'option'
	| 'touch-pad'
	| 'lb'
	| 'rb'
	| 'lt'
	| 'rt'
	| 'view'
	| 'menu'
	| 'share'

export type AxisName = 'left' | 'right' | number

const GenericButtonName = [
	'b',
	'a',
	'y',
	'x',
	'l',
	'r',
	'zl',
	'zr',
	'select',
	'start',
	'stick-left',
	'stick-right',
	'up',
	'down',
	'left',
	'right',
	'home',
] as const

// The two sticks of the standard layout, as its buttons are named above.
const GenericAxisName = ['left', 'right'] as const

type GamepadEvent =
	| {
			type: 'button'
			name: ButtonName
			pressed: boolean
			id: string
			devices: Gamepad[]
	  }
	| {type: 'axis'; name: AxisName; value: vec2; id: string}
	| {type: 'device'; devices: Gamepad[]}

/**
 * What a gamepad reads at one moment. Some browsers hand out the same
 * `Gamepad` object every frame and change it in place, so what it read the
 * frame before has to be copied to be compared with.
 */
interface Snapshot {
	readonly gamepad: Gamepad
	readonly buttons: readonly boolean[]
	readonly axes: readonly number[]
}

function connectedGamepads(): Gamepad[] {
	if (typeof navigator === 'undefined' || !navigator.getGamepads) return []
	return [...navigator.getGamepads()].filter((g): g is Gamepad => g !== null)
}

function infoOf(gamepad: Gamepad): GamepadInfo | undefined {
	return Matchers.find(m => m.match(gamepad))
}

function buttonNameOf(info: GamepadInfo | undefined, index: number): ButtonName {
	return info?.buttons?.[index] ?? GenericButtonName[index] ?? index
}

/** Whether the button called `name` is down on any connected gamepad, as of now. */
function isButtonDown(name: ButtonName, devices = connectedGamepads()): boolean {
	return devices.some(gamepad => {
		const info = infoOf(gamepad)
		if (info?.ignore) return false
		return gamepad.buttons.some(
			(button, i) => button.pressed && buttonNameOf(info, i) === name
		)
	})
}

function events(): Observable<GamepadEvent> {
	return singleton('gamepad', createEvents)
}

function createEvents(): Observable<GamepadEvent> {
	return new Observable<GamepadEvent>(sub => {
		let prev = new Map<string, Snapshot>()
		let raf = 0
		let stopped = false

		const scan = (devices: Gamepad[]) => {
			return new Map(
				devices.map(
					g =>
						[
							// Another pad can take the same slot between frames.
							`${g.index}:${g.id}`,
							{
								gamepad: g,
								buttons: g.buttons.map(b => b.pressed),
								axes: [...g.axes],
							},
						] as const
				)
			)
		}

		const tick = () => {
			if (stopped) return

			const devices = connectedGamepads()
			const curr = scan(devices)

			if (
				curr.size !== prev.size ||
				[...curr.keys()].some(key => !prev.has(key))
			) {
				sub.next({type: 'device', devices})
			}

			for (const [key, c] of curr.entries()) {
				const info = infoOf(c.gamepad)
				if (info?.ignore) continue

				const p = prev.get(key)
				if (!p) continue

				for (const [i, pressed] of c.buttons.entries()) {
					const prevPressed = p.buttons[i] ?? false
					if (pressed === prevPressed) continue
					sub.next({
						type: 'button',
						name: buttonNameOf(info, i),
						pressed,
						id: c.gamepad.id,
						devices,
					})
				}

				for (let i = 0; i * 2 < c.axes.length; i++) {
					const a: vec2 = [p.axes[i * 2], p.axes[i * 2 + 1]]
					const b: vec2 = [c.axes[i * 2], c.axes[i * 2 + 1]]
					if (!isEqual(a, b)) {
						const name = info?.axes?.[i] ?? GenericAxisName[i] ?? i
						sub.next({type: 'axis', name, value: b, id: c.gamepad.id})
					}
				}
			}

			prev = curr
			raf = requestAnimationFrame(tick)
		}

		raf = requestAnimationFrame(tick)

		return () => {
			stopped = true
			cancelAnimationFrame(raf)
		}
	}).pipe(share())
}

/**
 * The gamepads that are connected, each time one comes or goes. A state, so
 * each subscriber is told which there are at once.
 */
export function devices(): GlyphedObservable<Gamepad[]> {
	const obs = defer(() =>
		events().pipe(
			filter(
				(e): e is Extract<GamepadEvent, {type: 'device'}> =>
					e.type === 'device'
			),
			map(e => e.devices),
			startWith(connectedGamepads())
		)
	)
	return withGlyph(obs, [{type: 'iconify', icon: 'solar:gamepad-bold'}])
}

export function connected(): GlyphedObservable<boolean> {
	const obs = devices().pipe(
		map(d => d.length > 0),
		distinctUntilChanged()
	)
	return withGlyph(obs, [{type: 'iconify', icon: 'solar:gamepad-bold'}])
}

function buttonGlyph(name: ButtonName): GlyphedObservable<unknown>['glyph'] {
	const s = name.toString()
	return [
		{type: 'iconify', icon: 'solar:gamepad-bold'},
		s.length > 3 ? Case.title(s) : s.toUpperCase(),
	]
}

/**
 * Emits `true` while the button is held, `false` otherwise. A state, so each
 * subscriber is told how it stands at once: what it gates works from the
 * start. For the moment it goes down, pipe it through `rising()`.
 */
export function button(name: ButtonName): GlyphedObservable<boolean> {
	const obs = defer(() =>
		events().pipe(
			filter(
				(e): e is Extract<GamepadEvent, {type: 'device' | 'button'}> =>
					e.type === 'device' || (e.type === 'button' && e.name === name)
			),
			map(e => isButtonDown(name, e.devices)),
			startWith(isButtonDown(name)),
			distinctUntilChanged()
		)
	)
	return withGlyph(obs, buttonGlyph(name))
}

/**
 * Every button of every gamepad, as it goes down or up: for capturing which
 * one is pressed, where the name is not known beforehand.
 */
export function buttons(): GlyphedObservable<{
	name: ButtonName
	pressed: boolean
	id: string
}> {
	const obs = events().pipe(
		filter(
			(e): e is Extract<GamepadEvent, {type: 'button'}> => e.type === 'button'
		),
		map(({name, pressed, id}) => ({name, pressed, id}))
	)
	return withGlyph(obs, [{type: 'iconify', icon: 'solar:gamepad-bold'}])
}

/** The glyphs of a button, as a source made from it would carry. */
export function glyph(name: ButtonName): GlyphedObservable<unknown>['glyph'] {
	return buttonGlyph(name)
}

export function axis(name?: AxisName | null): GlyphedObservable<vec2> {
	const obs = events().pipe(
		filter(
			(e): e is Extract<GamepadEvent, {type: 'axis'}> =>
				e.type === 'axis' &&
				(name === undefined || name === null || e.name === name)
		),
		map(e => e.value)
	)
	return withGlyph(obs, [{type: 'iconify', icon: 'solar:gamepad-bold'}])
}

export function axisDirection(
	name?: AxisName | null,
	{step = 90, threshold = 0.5}: {step?: 45 | 90; threshold?: number} = {}
): GlyphedObservable<vec2 | null> {
	const obs = axis(name).pipe(
		map((dir): vec2 | null => {
			if (vec2.length(dir) < threshold) return null
			const angle = scalar.degrees(Math.atan2(dir[1], dir[0]))
			const q = scalar.quantize(angle, step)
			switch (q) {
				case -180:
					return [-1, 0]
				case -135:
					return [-1, -1]
				case -90:
					return [0, -1]
				case -45:
					return [1, -1]
				case 0:
					return [1, 0]
				case 45:
					return [1, 1]
				case 90:
					return [0, 1]
				case 135:
					return [-1, 1]
				case 180:
					return [-1, 0]
				default:
					throw new Error(`Unexpected angle: ${angle}`)
			}
		}),
		distinctUntilChanged(isEqual)
	)
	return withGlyph(obs, [{type: 'iconify', icon: 'solar:gamepad-bold'}])
}

type GamepadInfo = {
	match: (e: Gamepad) => boolean
	ignore?: boolean
	buttons?: ButtonName[]
	axes?: AxisName[]
}

const Matchers: GamepadInfo[] = [
	{
		match: g => g.id.includes('Joy-Con (R)'),
		buttons: [
			'a',
			'x',
			'b',
			'y',
			'rsl',
			'rsr',
			6,
			'zr',
			'r',
			'+',
			'stick-right',
			11,
			12,
			13,
			14,
			15,
			'home',
		],
		axes: ['right'],
	},
	{
		match: g => g.id.startsWith('Joy-Con (L)'),
		buttons: [
			'left',
			'down',
			'up',
			'right',
			'lsl',
			'lsr',
			'zl',
			7,
			'l',
			'-',
			'stick-left',
			11,
			12,
			13,
			14,
			15,
			'capture',
		],
		axes: ['left'],
	},
	{
		match: g => g.id.startsWith('Joy-Con L+R'),
		buttons: [
			'a',
			'b',
			'y',
			'x',
			'l',
			'r',
			'zl',
			'zr',
			'-',
			'+',
			'stick-left',
			'stick-right',
			'up',
			'down',
			'left',
			'right',
			'home',
			'capture',
			'lsl',
			'lsr',
			'rsl',
			'rsr',
		],
		axes: ['left', 'right'],
	},
	{
		match: g => g.id.startsWith('Joy-Con (L/R)'),
		ignore: true,
	},
	{
		match: g => g.id.startsWith('Pro Controller'),
		buttons: [
			'b',
			'a',
			'x',
			'y',
			'l',
			'r',
			'zl',
			'zr',
			'-',
			'+',
			'stick-left',
			'stick-right',
			'up',
			'down',
			'left',
			'right',
			'home',
			'capture',
		],
		axes: ['left', 'right'],
	},
	{
		match: g => g.id.startsWith('DualSense Wireless Controller'),
		buttons: [
			'x',
			'square',
			'circle',
			'triangle',
			'l1',
			'r1',
			'l2',
			'r2',
			'create',
			'option',
			'stick-left',
			'stick-right',
			'up',
			'down',
			'left',
			'right',
			'home',
			'touch-pad',
		],
		axes: ['left', 'right'],
	},
	{
		match: g => g.id.includes('Xbox'),
		buttons: [
			// Xbox places A at the bottom (buttons[0]) and B at the right
			// (buttons[1]) — the opposite of the Nintendo layout used by
			// GenericButtonName, so a/b are swapped here.
			'a',
			'b',
			'x',
			'y',
			'lb',
			'rb',
			'lt',
			'rt',
			'view',
			'menu',
			'stick-left',
			'stick-right',
			'up',
			'down',
			'left',
			'right',
			'home',
			'share',
		],
		axes: ['left', 'right'],
	},
]
