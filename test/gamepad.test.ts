import {afterEach, describe, expect, it, vi} from 'vitest'

import {collect, type FakeGamepad, installDom} from './dom'

afterEach(() => vi.unstubAllGlobals())

const load = () => import('../src/gamepad.js')

const pad = (id = 'Generic pad'): FakeGamepad => ({
	index: 0,
	id,
	buttons: Array.from({length: 17}, () => ({pressed: false})),
	axes: [0, 0, 0, 0],
})

describe('a gamepad', () => {
	it('tells a button as it goes down and up, though the browser changes it in place', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const gamepad = pad()
		dom.gamepads.push(gamepad)
		const b = collect(Gamepad.button('b'))
		expect(b.values).toEqual([false])

		dom.frame()
		// The same object, with what it reads changed: as a browser that hands out live gamepads does.
		gamepad.buttons[0].pressed = true
		dom.frame()
		dom.frame()
		gamepad.buttons[0].pressed = false
		dom.frame()
		expect(b.values).toEqual([false, true, false])
	})

	it('a button already held when listened to is told as held', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const gamepad = pad()
		gamepad.buttons[1].pressed = true
		dom.gamepads.push(gamepad)

		expect(collect(Gamepad.button('a')).values).toEqual([true])
		expect(collect(Gamepad.button('b')).values).toEqual([false])
	})

	it('tracks a held button as a pad leaves, returns or is replaced', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const gamepad = pad()
		gamepad.buttons[0].pressed = true
		dom.gamepads.push(gamepad)
		const b = collect(Gamepad.button('b'))
		const any = collect(Gamepad.buttons())

		dom.frame()
		dom.gamepads.length = 0
		dom.frame()
		expect(b.values).toEqual([true, false])
		dom.gamepads.push(gamepad)
		dom.frame()
		expect(b.values).toEqual([true, false, true])
		dom.gamepads[0] = pad('Other pad')
		dom.frame()
		expect(b.values).toEqual([true, false, true, false])
		expect(any.values).toEqual([])
	})

	it('stays held until the last pad releases the button', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const first = pad()
		const second = {...pad('Xbox'), index: 1}
		first.buttons[0].pressed = true
		second.buttons[1].pressed = true
		dom.gamepads.push(first, second)
		const b = collect(Gamepad.button('b'))
		const any = collect(Gamepad.buttons())

		dom.frame()
		first.buttons[0].pressed = false
		dom.frame()
		expect(b.values).toEqual([true])
		second.buttons[1].pressed = false
		dom.frame()
		expect(b.values).toEqual([true, false])
		expect(any.values).toEqual([
			{name: 'b', pressed: false, id: 'Generic pad'},
			{name: 'b', pressed: false, id: 'Xbox'},
		])
	})

	it('tells an axis as it moves', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const gamepad = pad()
		dom.gamepads.push(gamepad)
		const left = collect(Gamepad.axis('left'))

		dom.frame()
		gamepad.axes[0] = 0.5
		gamepad.axes[1] = -1
		dom.frame()
		dom.frame()
		expect(left.values).toEqual([[0.5, -1]])

		// A stick by its number is that stick, the first one included.
		const first = collect(Gamepad.axis(0))
		gamepad.axes[2] = 1
		dom.frame()
		expect(first.values).toEqual([])
	})

	it('tells which are connected, at once and as they come and go', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const devices = collect(Gamepad.devices())
		expect(devices.values.map(d => d.length)).toEqual([0])

		dom.gamepads.push(pad())
		dom.frame()
		expect(devices.values.map(d => d.length)).toEqual([0, 1])
		dom.gamepads.length = 0
		dom.frame()
		expect(devices.values.map(d => d.length)).toEqual([0, 1, 0])
	})

	it('tells any button, for one whose name is not known beforehand', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const gamepad = pad()
		dom.gamepads.push(gamepad)
		const any = collect(Gamepad.buttons())

		dom.frame()
		gamepad.buttons[9].pressed = true
		dom.frame()
		expect(any.values).toEqual([{name: 'start', pressed: true, id: 'Generic pad'}])
		expect(Gamepad.glyph('start')).toEqual(Gamepad.button('start').glyph)
	})

	it('stops asking for frames when nothing listens', async () => {
		const dom = installDom()
		const Gamepad = await load()
		const request = vi.fn(globalThis.requestAnimationFrame)
		vi.stubGlobal('requestAnimationFrame', request)

		const b = collect(Gamepad.button('b'))
		dom.frame()
		const asked = request.mock.calls.length
		b.stop()
		dom.frame()
		expect(request.mock.calls.length).toBe(asked)
	})
})
