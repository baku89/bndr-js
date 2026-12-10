import {afterEach, describe, expect, it, vi} from 'vitest'

import {collect, FakeElement, installDom} from './dom'

afterEach(() => vi.unstubAllGlobals())

const load = () => import('../src/pointer.js')

describe('a pointer', () => {
	it('says that it is not down at once, then as it goes down and up', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const pressed = collect(Pointer.pressed(el as never))

		expect(pressed.values).toEqual([false])
		dom.pointer(el, 'pointerdown')
		dom.pointer(el, 'pointermove')
		dom.pointer(el, 'pointerup')
		expect(pressed.values).toEqual([false, true, false])
	})

	it('is where it is on the page, or within an element', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		el.rect = {left: 100, top: 50}
		const client = collect(Pointer.position(el as never))
		const offset = collect(Pointer.position(el as never, {coordinate: 'offset'}))

		dom.pointer(el, 'pointermove', {clientX: 120, clientY: 80})
		expect(client.values).toEqual([[120, 80]])
		expect(offset.values).toEqual([[20, 30]])
	})

	it('is looked up by its selector when listened to, not before', async () => {
		const dom = installDom()
		const Pointer = await load()
		const down = Pointer.down('#late')

		const el = new FakeElement()
		dom.document.elements.set('#late', el)
		const fired = collect(down)
		dom.pointer(el, 'pointerdown')
		expect(fired.values).toHaveLength(1)
	})
})

describe('a drag', () => {
	it('goes from down, by each move, to up', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const drag = collect(Pointer.drag(el as never))

		dom.pointer(el, 'pointermove', {clientX: 5, clientY: 5})
		dom.pointer(el, 'pointerdown', {clientX: 10, clientY: 10})
		dom.pointer(el, 'pointermove', {clientX: 13, clientY: 14})
		dom.pointer(el, 'pointermove', {clientX: 20, clientY: 14})
		dom.pointer(el, 'pointerup', {clientX: 20, clientY: 14})

		expect(drag.values.map(d => d.type)).toEqual(['down', 'drag', 'drag', 'up'])
		expect(drag.values.map(d => [...d.delta])).toEqual([[0, 0], [3, 4], [7, 0], [0, 0]])
		expect([...drag.values[2].start]).toEqual([10, 10])
	})

	it('is kept by each that listens, so a second one does not start in the middle', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const source = Pointer.drag(el as never)
		const first = collect(source)

		dom.pointer(el, 'pointerdown', {clientX: 10, clientY: 10})
		const second = collect(source)
		dom.pointer(el, 'pointermove', {clientX: 20, clientY: 10})
		dom.pointer(el, 'pointerup', {clientX: 20, clientY: 10})

		expect(first.values.map(d => d.type)).toEqual(['down', 'drag', 'up'])
		expect(second.values).toEqual([])
	})
})

describe('pointers of one kind', () => {
	it('can be read from as an element can: where the pen is, and whether it is down', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const pen = Pointer.pen(el as never)
		const where = collect(Pointer.position(pen))
		const down = collect(Pointer.pressed(pen))
		const drawn = collect(Pointer.drag(pen))

		dom.pointer(el, 'pointerdown', {pointerType: 'mouse', clientX: 1, clientY: 1})
		dom.pointer(el, 'pointermove', {pointerType: 'mouse', clientX: 2, clientY: 2})
		dom.pointer(el, 'pointerup', {pointerType: 'mouse', clientX: 2, clientY: 2})
		expect(where.values).toEqual([])
		expect(down.values).toEqual([false])

		dom.pointer(el, 'pointerdown', {pointerType: 'pen', clientX: 5, clientY: 5})
		dom.pointer(el, 'pointermove', {pointerType: 'pen', clientX: 8, clientY: 9})
		dom.pointer(el, 'pointerup', {pointerType: 'pen', clientX: 8, clientY: 9})
		expect(where.values).toEqual([[5, 5], [8, 9], [8, 9]])
		expect(down.values).toEqual([false, true, false])
		expect(drawn.values.map(d => d.type)).toEqual(['down', 'drag', 'up'])
	})

	it('and of one button: a drag with the right one', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const right = collect(Pointer.drag(Pointer.button('right', el as never)))

		dom.pointer(el, 'pointerdown', {button: 0})
		dom.pointer(el, 'pointermove')
		dom.pointer(el, 'pointerup', {button: 0})
		expect(right.values).toEqual([])

		dom.pointer(el, 'pointerdown', {button: 2})
		dom.pointer(el, 'pointermove', {clientX: 4})
		dom.pointer(el, 'pointerup', {button: 2, clientX: 4})
		expect(right.values.map(d => d.type)).toEqual(['down', 'drag', 'up'])
	})
})

describe('how many pointers are down', () => {
	it('starts at none, and counts each as it comes and goes', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const count = collect(Pointer.pointerCount(el as never))

		dom.pointer(el, 'pointerdown', {pointerId: 1})
		dom.pointer(el, 'pointerdown', {pointerId: 2})
		dom.pointer(el, 'pointermove', {pointerId: 2})
		dom.pointer(el, 'pointerup', {pointerId: 1})
		dom.pointer(el, 'pointercancel', {pointerId: 2})
		expect(count.values).toEqual([0, 1, 2, 1, 0])
	})

	it('two fingers that do not move do not end what follows them', async () => {
		const dom = installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const errors: unknown[] = []
		const seen: unknown[] = []
		Pointer.gestureTransform(el as never).subscribe({
			next: value => seen.push(value),
			error: error => errors.push(error),
		})

		dom.pointer(el, 'pointerdown', {pointerId: 1, clientX: 0, clientY: 0})
		dom.pointer(el, 'pointerdown', {pointerId: 2, clientX: 0, clientY: 0})
		dom.pointer(el, 'pointermove', {pointerId: 2, clientX: 0, clientY: 0})
		dom.pointer(el, 'pointermove', {pointerId: 2, clientX: 10, clientY: 0})
		expect(errors).toEqual([])
		expect(seen.length).toBeGreaterThan(0)
	})
})

describe('the wheel', () => {
	it('scrolls, and pinches with the trackpad as CTRL + wheel', async () => {
		installDom()
		const Pointer = await load()
		const el = new FakeElement()
		const scroll = collect(Pointer.scroll(el as never))
		const pinch = collect(Pointer.pinch(el as never))

		el.dispatchEvent(Object.assign(new Event('wheel'), {deltaX: 1, deltaY: 2, ctrlKey: false}))
		el.dispatchEvent(Object.assign(new Event('wheel'), {deltaX: 0, deltaY: -3, ctrlKey: true}))
		expect(scroll.values).toEqual([[1, 2]])
		expect(pinch.values).toEqual([-3])
	})
})
