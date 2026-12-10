/**
 * A page that is only what the sources here listen to: a window, a document
 * and elements that are `EventTarget`s, frames that come when asked for, and
 * gamepads and MIDI inputs that say what a test makes them say. There is no
 * bubbling, so an event is dispatched on what listens to it, with `target`
 * saying where it was aimed.
 */

import {vi} from 'vitest'

export class FakeElement extends EventTarget {
	isContentEditable = false
	rect = {left: 0, top: 0}
	getBoundingClientRect() {
		return this.rect
	}
	matches() {
		return true
	}
	captured: number[] = []
	setPointerCapture(id: number) {
		this.captured.push(id)
	}
}
export class FakeInput extends FakeElement {}
export class FakeTextArea extends FakeElement {}
export class FakeSelect extends FakeElement {}

export interface Mods {
	meta?: boolean
	shift?: boolean
	alt?: boolean
	ctrl?: boolean
}

export interface FakeGamepad {
	index: number
	id: string
	buttons: {pressed: boolean}[]
	axes: number[]
}

export class FakeMidiInput extends EventTarget {
	state: 'connected' | 'disconnected' = 'connected'
	send(...data: number[]) {
		this.dispatchEvent(
			Object.assign(new Event('midimessage'), {data: Uint8Array.from(data)})
		)
	}
}

export interface Dom {
	window: EventTarget
	document: EventTarget & {hidden: boolean; elements: Map<string, FakeElement>}
	/** Runs what waits for the next frame. */
	frame(): void
	gamepads: (FakeGamepad | null)[]
	midi: EventTarget & {inputs: Map<string, FakeMidiInput>}
	keydown(code: string, init?: KeyInit): Event
	keyup(code: string, init?: KeyInit): Event
	pointer(
		target: EventTarget,
		type: string,
		init?: Record<string, unknown> & Mods
	): Event
}

interface KeyInit extends Mods {
	repeat?: boolean
	target?: EventTarget
	/** As if a handler before this one had called `preventDefault()`. */
	prevented?: boolean
	composing?: boolean
}

const MODIFIER_OF: Record<string, keyof Mods> = {
	Meta: 'meta',
	Shift: 'shift',
	Alt: 'alt',
	Control: 'ctrl',
}
const MODIFIER_OF_CODE: Record<string, keyof Mods> = {
	MetaLeft: 'meta',
	MetaRight: 'meta',
	ShiftLeft: 'shift',
	ShiftRight: 'shift',
	AltLeft: 'alt',
	AltRight: 'alt',
	ControlLeft: 'ctrl',
	ControlRight: 'ctrl',
}

/**
 * A new page, and no copy of the library that remembers the one before: import
 * what is tested after this, with `await import(…)`.
 */
export function installDom({userAgent = 'Macintosh'} = {}): Dom {
	vi.resetModules()
	delete (globalThis as Record<symbol, unknown>)[Symbol.for('bndr-js')]

	const window = new EventTarget()
	const elements = new Map<string, FakeElement>()
	const document = Object.assign(new EventTarget(), {
		hidden: false,
		elements,
		querySelector: (selector: string) => elements.get(selector) ?? null,
	})

	let frames = new Map<number, (time: number) => void>()
	let frameId = 0
	const gamepads: (FakeGamepad | null)[] = []
	const midi = Object.assign(new EventTarget(), {
		inputs: new Map<string, FakeMidiInput>(),
	})

	vi.stubGlobal('window', window)
	vi.stubGlobal('document', document)
	vi.stubGlobal('navigator', {
		userAgent,
		getGamepads: () => gamepads,
		requestMIDIAccess: () => Promise.resolve(midi),
	})
	vi.stubGlobal('HTMLElement', FakeElement)
	vi.stubGlobal('HTMLInputElement', FakeInput)
	vi.stubGlobal('HTMLTextAreaElement', FakeTextArea)
	vi.stubGlobal('HTMLSelectElement', FakeSelect)
	vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
		frames.set(++frameId, callback)
		return frameId
	})
	vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))

	const key = (type: string, code: string, init: KeyInit = {}) => {
		// A modifier's own keydown says that it is held, and its keyup that it is
		// not, unless the other of its pair still is.
		const own = MODIFIER_OF_CODE[code]
		const mods: Mods = {...(own ? {[own]: type === 'keydown'} : {}), ...init}
		const event = Object.assign(new Event(type, {cancelable: true}), {
			code,
			repeat: init.repeat ?? false,
			isComposing: init.composing ?? false,
			keyCode: 0,
			getModifierState: (name: string) => mods[MODIFIER_OF[name]] ?? false,
		})
		if (init.target) Object.defineProperty(event, 'target', {value: init.target})
		if (init.prevented) event.preventDefault()
		window.dispatchEvent(event)
		return event
	}

	return {
		window,
		document,
		gamepads,
		midi,
		frame() {
			const due = frames
			frames = new Map()
			for (const callback of due.values()) callback(0)
		},
		keydown: (code, init) => key('keydown', code, init),
		keyup: (code, init) => key('keyup', code, init),
		pointer(target, type, init = {}) {
			const event = Object.assign(new Event(type, {cancelable: true}), {
				clientX: 0,
				clientY: 0,
				pointerId: 1,
				pointerType: 'mouse',
				button: type === 'pointermove' ? -1 : 0,
				isPrimary: true,
				pressure: 0,
				getModifierState: (name: string) => init[MODIFIER_OF[name]] ?? false,
				...init,
			})
			target.dispatchEvent(event)
			return event
		},
	}
}

/** What a source has said, in order, and how to stop listening to it. */
export function collect<T>(source: {
	subscribe(next: (value: T) => void): {unsubscribe(): void}
}): {values: T[]; stop(): void} {
	const values: T[] = []
	const subscription = source.subscribe(value => values.push(value))
	return {values, stop: () => subscription.unsubscribe()}
}
