import {afterEach, describe, expect, it, vi} from 'vitest'

import {collect, FakeElement, FakeInput, installDom} from './dom'

afterEach(() => vi.unstubAllGlobals())

const load = () => import('../src/keyboard.js')

describe('a shortcut', () => {
	it('fires when exactly its keys are held, however it is spelled', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const saved = collect(Keyboard.shortcut('Cmd + S'))
		const other = collect(Keyboard.shortcut('s'))

		dom.keydown('MetaLeft')
		dom.keydown('KeyS', {meta: true})
		expect(saved.values).toHaveLength(1)
		expect(other.values).toHaveLength(0)

		dom.keyup('KeyS', {meta: true})
		dom.keyup('MetaLeft')
		dom.keydown('KeyS')
		expect(saved.values).toHaveLength(1)
		expect(other.values).toHaveLength(1)
	})

	it('does not fire again as the key repeats, unless asked to', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const once = collect(Keyboard.shortcut('right'))
		const repeating = collect(Keyboard.shortcut('right', {repeat: true}))

		dom.keydown('ArrowRight')
		dom.keydown('ArrowRight', {repeat: true})
		dom.keydown('ArrowRight', {repeat: true})
		expect(once.values).toHaveLength(1)
		expect(repeating.values).toHaveLength(3)
	})

	it('keeps the event from what else would take it, when asked to', async () => {
		const dom = installDom()
		const Keyboard = await load()
		collect(Keyboard.shortcut('cmd+s', {preventDefault: true}))

		dom.keydown('MetaLeft')
		expect(dom.keydown('KeyS', {meta: true}).defaultPrevented).toBe(true)
		expect(dom.keydown('KeyD', {meta: true}).defaultPrevented).toBe(false)
	})

	it('is not what is typed into a text field or an editor', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))
		const editor = Object.assign(new FakeElement(), {isContentEditable: true})

		dom.keydown('KeyS', {target: new FakeInput()})
		dom.keyup('KeyS', {target: new FakeInput()})
		dom.keydown('KeyS', {target: editor})
		dom.keyup('KeyS', {target: editor})
		expect(fired.values).toHaveLength(0)

		dom.keydown('KeyS', {target: new FakeElement()})
		expect(fired.values).toHaveLength(1)
	})

	it('leaves a key to a handler that has claimed it', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('esc'))

		dom.keydown('Escape', {prevented: true})
		dom.keyup('Escape')
		expect(fired.values).toHaveLength(0)
		dom.keydown('Escape')
		expect(fired.values).toHaveLength(1)
	})

	it('carries the glyphs of its keys', async () => {
		installDom()
		const Keyboard = await load()
		expect(Keyboard.shortcut('s+shift+cmd').glyph).toEqual(Keyboard.glyph('cmd+shift+s'))
		expect(Keyboard.glyph('cmd+shift+s').at(-1)).toBe('S')
		expect(Keyboard.normalize('S + ⌘')).toBe('command+s')
		expect(Keyboard.comboOf(['s', 'shift', 'command'])).toBe('command+shift+s')
	})
})

describe('keys that are let go of where it cannot be seen', () => {
	it('a modifier released in another window is released by the next event', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))
		const command = collect(Keyboard.pressed('cmd'))

		// CMD + TAB away: the keyup of CMD goes to the other window.
		dom.keydown('MetaLeft')
		expect(command.values).toEqual([false, true])
		dom.pointer(dom.window, 'pointermove')
		expect(command.values).toEqual([false, true, false])

		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)
	})

	it('everything is released when the window loses focus or the page is hidden', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))
		const space = collect(Keyboard.pressed('space'))

		dom.keydown('Space')
		dom.window.dispatchEvent(new Event('blur'))
		expect(space.values).toEqual([false, true, false])

		dom.keydown('KeyD')
		dom.document.hidden = true
		dom.document.dispatchEvent(new Event('visibilitychange'))
		dom.document.hidden = false

		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)
	})

	it('a key whose keyup lands in a text field is released', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))

		// A shortcut moves focus into a field, and the key comes up there.
		dom.keydown('Slash')
		dom.keyup('Slash', {target: new FakeInput()})
		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)
	})

	it('a key whose keyup was claimed by another handler is released', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))

		dom.keydown('KeyK')
		dom.keyup('KeyK', {prevented: true})
		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)
	})

	it('keys held with CMD are released with it, as macOS sends no keyup for them', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('cmd+s'))

		dom.keydown('MetaLeft')
		dom.keydown('KeyZ', {meta: true})
		dom.keyup('MetaLeft')

		dom.keydown('MetaLeft')
		dom.keydown('KeyS', {meta: true})
		expect(fired.values).toHaveLength(1)
	})

	it('CapsLock does not stay held', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))

		dom.keydown('CapsLock')
		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)
	})

	it('Control is a key of its own on Apple, and the primary modifier elsewhere', async () => {
		let dom = installDom({userAgent: 'Macintosh'})
		let Keyboard = await load()
		let control = collect(Keyboard.shortcut('control+a'))
		let primary = collect(Keyboard.shortcut('ctrl+a'))
		dom.keydown('ControlRight')
		dom.keydown('KeyA', {ctrl: true})
		expect([control.values.length, primary.values.length]).toEqual([1, 0])
		expect(Keyboard.isModifier('⌃')).toBe(true)

		dom = installDom({userAgent: 'Windows NT 10.0'})
		Keyboard = await load()
		control = collect(Keyboard.shortcut('control+a'))
		primary = collect(Keyboard.shortcut('cmd+a'))
		dom.keydown('ControlLeft')
		dom.keydown('KeyA', {ctrl: true})
		expect([control.values.length, primary.values.length]).toEqual([0, 1])
	})
})

describe('a key that is held', () => {
	it('says how it stands at once, to each that listens', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const shift = Keyboard.pressed('shift')

		const first = collect(shift)
		expect(first.values).toEqual([false])

		dom.keydown('ShiftLeft')
		const second = collect(shift)
		expect(first.values).toEqual([false, true])
		expect(second.values).toEqual([true])

		dom.keyup('ShiftLeft')
		expect(second.values).toEqual([true, false])
	})

	it('a combination is held only while exactly its keys are', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const held = collect(Keyboard.held('shift+space'))

		dom.keydown('Space')
		dom.keydown('ShiftLeft')
		dom.keydown('KeyA', {shift: true})
		dom.keyup('KeyA', {shift: true})
		dom.keyup('Space', {shift: true})
		expect(held.values).toEqual([false, true, false, true, false])
	})

	it('the keys held are told as they change', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const keys = collect(Keyboard.pressedKeys())

		dom.keydown('ShiftLeft')
		dom.keydown('KeyA', {shift: true})
		dom.keyup('KeyA', {shift: true})
		expect(keys.values.map(Keyboard.comboOf)).toEqual(['', 'shift', 'shift+a', 'shift'])
	})
})

describe('what listens to the keyboard', () => {
	it('is taken off the window when nothing listens, and put back when something does', async () => {
		const dom = installDom()
		const add = vi.spyOn(dom.window, 'addEventListener')
		const remove = vi.spyOn(dom.window, 'removeEventListener')
		const Keyboard = await load()

		const first = collect(Keyboard.shortcut('a'))
		const second = collect(Keyboard.shortcut('b'))
		const listening = add.mock.calls.length
		expect(listening).toBeGreaterThan(0)

		first.stop()
		expect(remove).not.toHaveBeenCalled()
		second.stop()
		expect(remove).toHaveBeenCalledTimes(listening)

		// As after a hot reload: what was bound is unbound, and bound again.
		const again = collect(Keyboard.shortcut('a'))
		dom.keydown('KeyA')
		expect(again.values).toHaveLength(1)
		expect(first.values).toHaveLength(0)
	})

	it('is one for the page, however many copies of the library there are', async () => {
		const dom = installDom()
		const add = vi.spyOn(dom.window, 'addEventListener')
		const One = await load()
		const one = collect(One.shortcut('cmd+s', {preventDefault: true}))
		const listening = add.mock.calls.length

		// A second copy, as a dependency that bundles its own, or the module
		// as it is after a hot reload while what was bound before still is.
		vi.resetModules()
		const Other = await load()
		expect(Other).not.toBe(One)
		const other = collect(Other.shortcut('cmd+s', {preventDefault: true}))
		expect(add.mock.calls.length).toBe(listening)

		dom.keydown('MetaLeft')
		dom.keydown('KeyS', {meta: true})
		expect(one.values).toHaveLength(1)
		expect(other.values).toHaveLength(1)
	})
})

describe('a modifier', () => {
	it('is told once as it goes down, and stays held while one of its pair is', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const down = collect(Keyboard.keydown('shift'))
		const held = collect(Keyboard.pressed('shift'))

		dom.keydown('ShiftLeft')
		expect(down.values).toHaveLength(1)

		dom.keydown('ShiftRight')
		dom.keyup('ShiftLeft', {shift: true})
		expect(held.values).toEqual([false, true])
		dom.keyup('ShiftRight')
		expect(held.values).toEqual([false, true, false])
	})
})

describe('a key that stopped repeating long ago', () => {
	it('is released when another key is pressed, and one that still repeats is not', async () => {
		vi.useFakeTimers()
		try {
			const dom = installDom()
			const Keyboard = await load()
			const fired = collect(Keyboard.shortcut('s'))
			const space = collect(Keyboard.pressed('space'))

			// Really held: it repeats.
			dom.keydown('Space')
			vi.advanceTimersByTime(2000)
			dom.keydown('Space', {repeat: true})
			vi.advanceTimersByTime(2000)
			dom.keydown('KeyS')
			expect(space.values).toEqual([false, true])
			expect(fired.values).toHaveLength(0)
			dom.keyup('KeyS')
			dom.keyup('Space')

			// Its keyup was lost: it says nothing for a long while.
			dom.keydown('KeyP')
			vi.advanceTimersByTime(3000)
			dom.keydown('KeyS')
			expect(fired.values).toHaveLength(1)
		} finally {
			vi.useRealTimers()
		}
	})

	it('is released as a native dialog returns, which is put back as it was once nothing listens', async () => {
		const dom = installDom()
		const native = vi.fn(() => true)
		Object.assign(dom.window, {confirm: native})
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))
		const asked = collect(Keyboard.shortcut('cmd+p'))

		dom.keydown('MetaLeft')
		dom.keydown('KeyP', {meta: true})
		// The keyups go to the dialog, and never come here.
		expect((dom.window as unknown as {confirm(): boolean}).confirm()).toBe(true)
		expect(native).toHaveBeenCalledTimes(1)

		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)

		fired.stop()
		asked.stop()
		expect((dom.window as unknown as {confirm: unknown}).confirm).toBe(native)
	})

	it('everything is released when asked to', async () => {
		const dom = installDom()
		const Keyboard = await load()
		const fired = collect(Keyboard.shortcut('s'))
		dom.keydown('KeyK')
		Keyboard.releaseAll()
		dom.keydown('KeyS')
		expect(fired.values).toHaveLength(1)
	})
})
