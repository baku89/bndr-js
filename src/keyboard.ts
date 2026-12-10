import Case from 'case'
import {defer, Observable, share} from 'rxjs'
import {distinctUntilChanged, filter, map, startWith} from 'rxjs/operators'

import {Glyph, GlyphedObservable, Glyphs, withGlyph} from './types.js'
import {singleton} from './utils.js'

const isApple = /mac|ipod|iphone|ipad/i.test(navigator.userAgent)

const MetaName = isApple ? 'command' : 'ctrl'
const AltName = isApple ? 'option' : 'alt'
// On Apple the Control key is a key of its own (`⌃`); elsewhere it is the
// primary modifier, the same one `command` stands for.
const ControlName = isApple ? 'control' : MetaName

const normalizedKeyName = new Map<string, string>([
	['⌘', MetaName],
	['meta', MetaName],
	['cmd', MetaName],
	['ctrl', MetaName],
	['⌥', AltName],
	['option', AltName],
	['alt', AltName],
	['⇧', 'shift'],
	['⌃', 'control'],
	['return', 'enter'],
])

const KeyNameToGlyph = new Map<string, Glyph>([
	[
		'command',
		isApple ? {type: 'iconify', icon: 'mdi:apple-keyboard-command'} : 'Ctrl',
	],
	[
		'option',
		isApple ? {type: 'iconify', icon: 'mdi:apple-keyboard-option'} : 'Alt',
	],
	[
		'shift',
		isApple ? {type: 'iconify', icon: 'mdi:apple-keyboard-shift'} : 'Shift',
	],
	['control', {type: 'iconify', icon: 'mdi:apple-keyboard-control'}],
	['up', {type: 'iconify', icon: 'mdi:arrow-up'}],
	['down', {type: 'iconify', icon: 'mdi:arrow-down'}],
	['left', {type: 'iconify', icon: 'mdi:arrow-left'}],
	['right', {type: 'iconify', icon: 'mdi:arrow-right'}],
])

const KeyCodeToChar = new Map<string, string>([
	['Minus', '-'],
	['Equal', '='],
	['Comma', ','],
	['Period', '.'],
	['Slash', '/'],
	['Backquote', '`'],
	['BracketLeft', '['],
	['BracketRight', ']'],
	['Backslash', '\\'],
	['Semicolon', ';'],
	['Quote', "'"],
	['ArrowUp', 'up'],
	['ArrowDown', 'down'],
	['ArrowLeft', 'left'],
	['ArrowRight', 'right'],
	['MetaLeft', MetaName],
	['MetaRight', MetaName],
	['ShiftLeft', 'shift'],
	['ShiftRight', 'shift'],
	['ControlLeft', ControlName],
	['ControlRight', ControlName],
	['AltLeft', AltName],
	['AltRight', AltName],
	['Escape', 'esc'],
	['Backspace', 'backspace'],
])

const SpecialKeys = new Set(['shift', MetaName, AltName, ControlName])

/**
 * Maps W3C modifier names (used by `KeyboardEvent.getModifierState()` and
 * available on every UI event) to our internal key names. On non-Apple
 * platforms `Meta` is intentionally omitted because the Win key is conflated
 * into `'ctrl'` by the keycode map; reconciling it would clobber state.
 */
const ReconcilableModifiers: ReadonlyArray<readonly [string, string]> = isApple
	? [
			['Shift', 'shift'],
			['Control', ControlName],
			['Alt', AltName],
			['Meta', MetaName],
		]
	: [
			['Shift', 'shift'],
			['Control', 'ctrl'],
			['Alt', AltName],
		]

const KeyOrder = new Map(
	[
		MetaName,
		AltName,
		'shift',
		'control',
		'up',
		'down',
		'left',
		'right',
		'space',
		'enter',
		'backspace',
		'capslock',
		'esc',
	].map((k, i) => [k, i] as const)
)

function normalizeCodeToKey(code: string): string {
	if (code.startsWith('Key')) return code.slice(3).toLowerCase()
	if (code.startsWith('Digit')) return code.slice(5)
	return KeyCodeToChar.get(code) ?? code.toLowerCase()
}

/**
 * Whether a key event is aimed at something the user types into: a text
 * field, a text area, a select, or anything `contenteditable` (as a code
 * editor is). Keys pressed there are text, not shortcuts.
 */
function isEditable(target: EventTarget | null): boolean {
	if (!target) return false
	if (
		target instanceof HTMLInputElement ||
		(typeof HTMLTextAreaElement !== 'undefined' &&
			target instanceof HTMLTextAreaElement) ||
		(typeof HTMLSelectElement !== 'undefined' &&
			target instanceof HTMLSelectElement)
	) {
		return true
	}
	return (target as Partial<HTMLElement>).isContentEditable === true
}

function normalizeHotkey(hotkey: string): string {
	const keys = hotkey
		.toLowerCase()
		.replace(/ +?/g, '')
		.split('+')
		.filter(k => k !== '')
		.map(k => normalizedKeyName.get(k) ?? k)
	return convertKeysToHotkey(keys)
}

function convertKeysToHotkey(keys: Iterable<string>): string {
	return [...keys]
		.sort((a, b) => {
			const orderA = KeyOrder.get(a) ?? a.charCodeAt(0) + 0xff
			const orderB = KeyOrder.get(b) ?? b.charCodeAt(0) + 0xff
			return orderA - orderB
		})
		.join('+')
}

function hotkeyToGlyph(hotkey: string): Glyphs {
	return hotkey
		.split('+')
		.reduce((keys: string[], k: string) => {
			if (k === '' && keys.at(-1) === '') k = '+'
			return [...keys, k]
		}, [])
		.filter(k => k !== '')
		.map(k => KeyNameToGlyph.get(k) ?? Case.title(k))
}

interface KeyEvent {
	type: 'keydown' | 'keyup'
	key: string
	repeat: boolean
	pressedKeys: Set<string>
	preventDefault: () => void
	stopPropagation: () => void
}

interface Options {
	preventDefault?: boolean
	stopPropagation?: boolean
}

interface HotkeyOptions extends Options {
	repeat?: boolean
}

type ModifierStateProvider = {
	getModifierState?: (key: string) => boolean
}

/**
 * The one keyboard of the page: the keys believed to be held, and the stream
 * of key events. Shortcuts match against the set exactly, so a key left
 * behind in it (its keyup never reached us) would silently break every
 * shortcut until that key is pressed again. Besides the keydown/keyup pair,
 * the set is therefore reconciled from several other signals: the modifier
 * state on every key/pointer/wheel event, window blur / page hide, a keyup
 * that lands in a text field or was claimed by another handler, and macOS's
 * one-sided CapsLock events.
 */
interface Keyboard {
	readonly pressedKeys: Set<string>
	readonly events$: Observable<KeyEvent>
	/** Releases every key, while the keyboard is listened to. */
	release: (() => void) | null
}

/**
 * A key that is really held repeats every few milliseconds, so one that has
 * not for this long, by the time another key is pressed, was let go of
 * without its keyup arriving. Longer than any "delay until repeat" an OS
 * offers (macOS at its slowest is about two seconds).
 */
const STUCK_MS = 2500

/** While one of these is up the page gets no key events at all. */
const NATIVE_DIALOGS = ['alert', 'confirm', 'prompt'] as const

function keyboard(): Keyboard {
	return singleton('keyboard', createKeyboard)
}

function events(): Observable<KeyEvent> {
	return keyboard().events$
}

function createKeyboard(): Keyboard {
	const pressedKeys = new Set<string>()
	const self: Keyboard = {pressedKeys, events$: null!, release: null}
	const events$ = new Observable<KeyEvent>(sub => {
		/** When each key that is held last said so, by a keydown or a repeat of it. */
		const lastDown = new Map<string, number>()

		const synth = (type: 'keydown' | 'keyup', key: string): KeyEvent => ({
			type,
			key,
			repeat: false,
			pressedKeys: new Set(pressedKeys),
			preventDefault: () => undefined,
			stopPropagation: () => undefined,
		})

		// macOS swallows the keyup of non-special keys held during a Cmd-up.
		// Force-release them when the meta key goes up on Apple.
		const releaseNonSpecial = () => {
			const released: string[] = []
			for (const k of pressedKeys) {
				if (!SpecialKeys.has(k)) released.push(k)
			}
			for (const key of released) {
				pressedKeys.delete(key)
				sub.next(synth('keyup', key))
			}
		}

		// On focus loss / tab hide we get no keyup events. Force-clear so
		// downstream `pressed()` streams don't get stuck reporting `true`.
		const releaseAll = () => {
			const all = [...pressedKeys]
			pressedKeys.clear()
			lastDown.clear()
			for (const key of all) sub.next(synth('keyup', key))
		}

		// A key other than a modifier that stopped repeating long ago was let
		// go of where it could not be seen: while a native dialog was up, or
		// in another window that took the focus without a blur.
		const releaseStuck = (except?: string) => {
			const now = Date.now()
			for (const key of [...pressedKeys]) {
				if (key === except || SpecialKeys.has(key)) continue
				if (now - (lastDown.get(key) ?? now) <= STUCK_MS) continue
				pressedKeys.delete(key)
				lastDown.delete(key)
				sub.next(synth('keyup', key))
			}
		}

		// Synthesize keydown/keyup for any modifier whose live state (per
		// `getModifierState`) disagrees with our tracked state. Called on
		// every input event so we self-heal even when explicit keyup events
		// were swallowed by the OS, focus changes, or browser shortcuts.
		//
		// `own` is the key the event itself is about, where the event is told
		// as it is right after: telling it here as well would tell it twice.
		const reconcileModifiers = (e: ModifierStateProvider, own?: string) => {
			if (typeof e.getModifierState !== 'function') return
			for (const [w3c, ours] of ReconcilableModifiers) {
				if (ours === own) continue
				const isHeld = e.getModifierState(w3c)
				const wasHeld = pressedKeys.has(ours)
				if (wasHeld && !isHeld) {
					pressedKeys.delete(ours)
					if (isApple && ours === MetaName) releaseNonSpecial()
					sub.next(synth('keyup', ours))
				} else if (!wasHeld && isHeld) {
					pressedKeys.add(ours)
					sub.next(synth('keydown', ours))
				}
			}
		}

		// IME composition fires phantom keydown/keyup events (often with
		// `key === 'Process'` or keyCode 229) that don't represent the user's
		// real intent — skip them entirely. Modifier reconciliation is still
		// done because modifier state tracking is unaffected by IME.
		const isPhantom = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229

		const stillHeld = (e: ModifierStateProvider, key: string) =>
			typeof e.getModifierState === 'function' &&
			ReconcilableModifiers.some(
				([w3c, ours]) => ours === key && e.getModifierState!(w3c)
			)

		const onKeydown = (e: KeyboardEvent) => {
			const key = normalizeCodeToKey(e.code)
			releaseStuck(key)
			if (isEditable(e.target)) return
			// A closer/earlier handler (e.g. a modal listening in the capture
			// phase) may have already claimed this key by calling
			// `preventDefault()`. Bndr listens on `window` in the bubble phase,
			// so by now `defaultPrevented` reflects that — yield the key to them.
			const told = !isPhantom(e) && !e.defaultPrevented
			reconcileModifiers(e, told ? key : undefined)
			if (!told) return
			pressedKeys.add(key)
			lastDown.set(key, Date.now())
			sub.next({
				type: 'keydown',
				key,
				repeat: e.repeat,
				pressedKeys: new Set(pressedKeys),
				preventDefault: e.preventDefault.bind(e),
				stopPropagation: e.stopPropagation.bind(e),
			})
			// macOS sends keydown when CapsLock turns on and keyup when it turns
			// off, so treat it as momentary rather than letting it sit in the set,
			// where it would keep every shortcut from matching.
			if (key === 'capslock') pressedKeys.delete(key)
		}

		const onKeyup = (e: KeyboardEvent) => {
			releaseStuck(normalizeCodeToKey(e.code))
			if (isEditable(e.target)) {
				// Even when the keyup lands in a text field (a shortcut moved focus
				// into one), the key is no longer held: always clear it, and say so
				// if it had been reported as pressed.
				const key = normalizeCodeToKey(e.code)
				if (!pressedKeys.delete(key)) return
				if (isApple && key === MetaName) releaseNonSpecial()
				sub.next(synth('keyup', key))
				return
			}
			if (isPhantom(e)) {
				reconcileModifiers(e)
				return
			}
			// See `onKeydown`: skip keys an earlier handler already claimed, but
			// still reconcile modifier state so held-state tracking stays honest.
			// The key is no longer held all the same: if it stayed in the set,
			// no shortcut would match until it was pressed again.
			if (e.defaultPrevented) {
				const claimed = normalizeCodeToKey(e.code)
				if (pressedKeys.delete(claimed)) {
					if (isApple && claimed === MetaName) releaseNonSpecial()
					sub.next(synth('keyup', claimed))
				}
				reconcileModifiers(e)
				return
			}
			const key = normalizeCodeToKey(e.code)
			// One of a pair, as the left Shift with the right still down: the
			// modifier is held yet.
			if (stillHeld(e, key)) return
			pressedKeys.delete(key)
			if (isApple && key === MetaName) releaseNonSpecial()
			sub.next({
				type: 'keyup',
				key,
				repeat: false,
				pressedKeys: new Set(pressedKeys),
				preventDefault: e.preventDefault.bind(e),
				stopPropagation: e.stopPropagation.bind(e),
			})
			reconcileModifiers(e)
		}

		const onPointerOrWheel = (e: PointerEvent | WheelEvent) => {
			reconcileModifiers(e)
		}

		// Whatever was held when the window lost the focus, or got it back, is
		// not known to be held any more.
		const onBlur = () => releaseAll()
		const onVisibilityChange = () => {
			if (document.hidden) releaseAll()
		}

		// In the capture phase, so that the modifiers are read from a press
		// even where something keeps it from bubbling up to the window.
		const reading = {passive: true, capture: true} as const

		window.addEventListener('keydown', onKeydown)
		window.addEventListener('keyup', onKeyup)
		window.addEventListener('pointermove', onPointerOrWheel, reading)
		window.addEventListener('pointerdown', onPointerOrWheel, reading)
		window.addEventListener('wheel', onPointerOrWheel, reading)
		window.addEventListener('blur', onBlur)
		window.addEventListener('focus', onBlur)
		document.addEventListener('visibilitychange', onVisibilityChange)

		// While a native dialog is up no key event reaches the page, so the
		// key that opened it never comes up: everything is released as it
		// returns. Each is put back as it was once nothing listens.
		const dialogs = window as unknown as Record<
			string,
			((...args: unknown[]) => unknown) | undefined
		>
		const restore = NATIVE_DIALOGS.flatMap(name => {
			const native = dialogs[name]
			if (typeof native !== 'function') return []
			const wrapped = function (this: unknown, ...args: unknown[]) {
				try {
					return native.apply(window, args)
				} finally {
					releaseAll()
				}
			}
			dialogs[name] = wrapped
			return [
				() => {
					if (dialogs[name] === wrapped) dialogs[name] = native
				},
			]
		})

		self.release = releaseAll

		return () => {
			self.release = null
			restore.forEach(put => put())
			window.removeEventListener('keydown', onKeydown)
			window.removeEventListener('keyup', onKeyup)
			window.removeEventListener('pointermove', onPointerOrWheel, reading)
			window.removeEventListener('pointerdown', onPointerOrWheel, reading)
			window.removeEventListener('wheel', onPointerOrWheel, reading)
			window.removeEventListener('blur', onBlur)
			window.removeEventListener('focus', onBlur)
			document.removeEventListener('visibilitychange', onVisibilityChange)
			// Nothing is known of the keys while nobody listens.
			pressedKeys.clear()
		}
	}).pipe(share())
	;(self as {events$: Observable<KeyEvent>}).events$ = events$
	return self
}

/** A single key by the one name it goes by here: `cmd` is `command`. */
function normalizeKey(key: string): string {
	const lower = key.trim().toLowerCase()
	return normalizedKeyName.get(lower) ?? lower
}

function applyOptions(e: KeyEvent, opts?: Options) {
	if (opts?.preventDefault) e.preventDefault()
	if (opts?.stopPropagation) e.stopPropagation()
}

/**
 * Emits `true` while `key` is held, `false` otherwise. It is a state rather
 * than an event, so each subscriber is told how it stands at once, on
 * subscribing: `false`, unless the key is already known to be held. A stream
 * gated by it (`withLatestFrom`, `combineLatest`, `gate`) therefore works from
 * the start, and again after resubscribing, as on a hot reload.
 */
export function pressed(
	key: string,
	opts?: Options
): GlyphedObservable<boolean> {
	const name = normalizeKey(key)
	const obs = defer(() =>
		events().pipe(
			filter(e => e.key === name && !e.repeat),
			map(e => {
				applyOptions(e, opts)
				return e.type === 'keydown'
			}),
			startWith(keyboard().pressedKeys.has(name)),
			distinctUntilChanged()
		)
	)
	return withGlyph(obs, hotkeyToGlyph(name))
}

/**
 * Bangs on each keydown of `key`.
 */
export function keydown(key: string, opts?: Options): GlyphedObservable<void> {
	const name = normalizeKey(key)
	const obs = events().pipe(
		filter(e => e.type === 'keydown' && e.key === name && !e.repeat),
		map((e): void => {
			applyOptions(e, opts)
		})
	)
	return withGlyph(obs, hotkeyToGlyph(name))
}

/**
 * Bangs on each keyup of `key`.
 */
export function keyup(key: string, opts?: Options): GlyphedObservable<void> {
	const name = normalizeKey(key)
	const obs = events().pipe(
		filter(e => e.type === 'keyup' && e.key === name),
		map((e): void => {
			applyOptions(e, opts)
		})
	)
	return withGlyph(obs, hotkeyToGlyph(name))
}

/**
 * Emits `true` while exactly the keys of `combo` are held, `false` otherwise:
 * the held state of a shortcut, as {@link pressed} is of one key. Like it,
 * each subscriber is told how it stands at once.
 */
export function held(combo: string, opts?: Options): GlyphedObservable<boolean> {
	const normalized = normalizeHotkey(combo)
	const obs = defer(() =>
		events().pipe(
			filter(e => !e.repeat),
			map(e => {
				const matches = convertKeysToHotkey(e.pressedKeys) === normalized
				if (matches) applyOptions(e, opts)
				return matches
			}),
			startWith(convertKeysToHotkey(keyboard().pressedKeys) === normalized),
			distinctUntilChanged()
		)
	)
	return withGlyph(obs, hotkeyToGlyph(normalized))
}

/**
 * The keys held now, each time they change: for capturing a shortcut as it is
 * pressed, or showing what is held.
 */
export function pressedKeys(): Observable<ReadonlySet<string>> {
	return defer(() =>
		events().pipe(
			filter(e => !e.repeat),
			map((e): ReadonlySet<string> => e.pressedKeys),
			startWith<ReadonlySet<string>>(new Set(keyboard().pressedKeys))
		)
	)
}

/**
 * The shortcut that a set of held keys makes, as {@link normalize} writes it:
 * the inverse of holding it down.
 */
export function comboOf(keys: Iterable<string>): string {
	return convertKeysToHotkey(keys)
}

/**
 * Has every key be let go of, as far as is known here: for after something
 * that takes the keyboard away without a keyup, where that is known to have
 * happened (a dialog of one's own, a focus trap).
 */
export function releaseAll(): void {
	keyboard().release?.()
}

/** Whether `key` is one that is only held with others. */
export function isModifier(key: string): boolean {
	return SpecialKeys.has(normalizeKey(key))
}

/**
 * Bangs when `combo` (e.g. `'cmd+s'`) is pressed.
 */
export function shortcut(
	combo: string,
	opts?: HotkeyOptions
): GlyphedObservable<void> {
	const normalized = normalizeHotkey(combo)
	const obs = events().pipe(
		filter(
			e =>
				e.type === 'keydown' &&
				convertKeysToHotkey(e.pressedKeys) === normalized &&
				(opts?.repeat ? true : !e.repeat)
		),
		map((e): void => {
			applyOptions(e, opts)
		})
	)
	return withGlyph(obs, hotkeyToGlyph(normalized))
}

/**
 * The glyphs of a key or a shortcut, as a source made from it would carry:
 * for showing `cmd+s` in a menu or a tooltip without subscribing to anything.
 */
export function glyph(combo: string): Glyphs {
	return hotkeyToGlyph(normalizeHotkey(combo))
}

/**
 * A shortcut in the one way it is written here, however it was spelled:
 * `Cmd + S`, `⌘+s` and `s+command` are all `command+s` (on Apple). Two
 * shortcuts are the same when this gives the same text.
 */
export function normalize(combo: string): string {
	return normalizeHotkey(combo)
}

/**
 * Raw key event stream. Useful for advanced cases.
 */
export function all(): Observable<KeyEvent> {
	return events()
}

export type {KeyEvent}
