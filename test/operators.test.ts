import {Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {cascade, combineLatest, merge, sequence} from '../src/combinators/index.js'
import {
	autoRepeat,
	falling,
	gate,
	lerp,
	longPress,
	multiPress,
	rising,
	toggle,
	tween,
} from '../src/operators/index.js'
import {withGlyph} from '../src/types.js'
import {collect, installDom} from './dom'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('rising and falling', () => {
	it('bang as a value becomes truthy, or falsy, and not for where it starts', () => {
		const held = new Subject<boolean>()
		const down = collect(held.pipe(rising()))
		const up = collect(held.pipe(falling()))

		held.next(false)
		expect([down.values.length, up.values.length]).toEqual([0, 0])
		held.next(true)
		held.next(true)
		expect([down.values.length, up.values.length]).toEqual([1, 0])
		held.next(false)
		expect([down.values.length, up.values.length]).toEqual([1, 1])
	})

	it('what is already held when listened to does not bang until it is pressed again', () => {
		const held = new Subject<boolean>()
		const down = collect(held.pipe(rising()))

		held.next(true)
		expect(down.values).toHaveLength(0)
		held.next(false)
		held.next(true)
		expect(down.values).toHaveLength(1)
	})

	it('keep the glyph of what they are of', () => {
		const held = withGlyph(new Subject<boolean>(), ['A'])
		expect((held.pipe(rising()) as typeof held).glyph).toEqual(['A'])
		expect((held.pipe(longPress(10)) as typeof held).glyph).toEqual(['A'])
		expect((held.pipe(toggle()) as typeof held).glyph).toEqual(['A'])
	})
})

describe('toggle', () => {
	it('is off at first, and flips with each press', () => {
		const press = new Subject<void>()
		const on = collect(press.pipe(toggle()))
		press.next()
		press.next()
		press.next()
		expect(on.values).toEqual([false, true, false, true])
	})
})

describe('gate', () => {
	it('lets through only while what opens it is truthy', () => {
		const moves = new Subject<number>()
		const open = new Subject<boolean>()
		const through = collect(moves.pipe(gate(open)))

		moves.next(1)
		open.next(true)
		moves.next(2)
		open.next(false)
		moves.next(3)
		expect(through.values).toEqual([2])
	})

	it('inverted, it is open until told otherwise', () => {
		const scroll = new Subject<number>()
		const option = new Subject<boolean>()
		const pan = collect(scroll.pipe(gate(option, {invert: true})))

		scroll.next(1)
		option.next(true)
		scroll.next(2)
		option.next(false)
		scroll.next(3)
		expect(pan.values).toEqual([1, 3])
	})

	it('stops listening to both when it is no longer listened to', () => {
		const moves = new Subject<number>()
		const open = new Subject<boolean>()
		const through = collect(moves.pipe(gate(open)))
		through.stop()
		expect([moves.observed, open.observed]).toEqual([false, false])
	})
})

describe('longPress', () => {
	it('fires when held for long enough, and not when let go of before', () => {
		const held = new Subject<boolean>()
		const long = collect(held.pipe(longPress(500)))

		held.next(true)
		vi.advanceTimersByTime(300)
		held.next(false)
		vi.advanceTimersByTime(500)
		expect(long.values).toEqual([])

		held.next(true)
		vi.advanceTimersByTime(500)
		expect(long.values).toEqual([true])
	})
})

describe('autoRepeat', () => {
	it('bangs once when pressed, then again and again while held', () => {
		const held = new Subject<boolean>()
		const nudges = collect(held.pipe(autoRepeat(50, 400)))

		held.next(true)
		expect(nudges.values).toHaveLength(1)
		vi.advanceTimersByTime(399)
		expect(nudges.values).toHaveLength(1)
		vi.advanceTimersByTime(1)
		expect(nudges.values).toHaveLength(2)
		vi.advanceTimersByTime(150)
		expect(nudges.values).toHaveLength(5)

		held.next(false)
		vi.advanceTimersByTime(1000)
		expect(nudges.values).toHaveLength(5)
	})

	it('stops when it is no longer listened to', () => {
		const held = new Subject<boolean>()
		const nudges = collect(held.pipe(autoRepeat(50)))
		held.next(true)
		nudges.stop()
		vi.advanceTimersByTime(1000)
		expect(nudges.values).toHaveLength(1)
		expect(vi.getTimerCount()).toBe(0)
	})
})

describe('multiPress', () => {
	it('bangs for presses that come quickly one after another', () => {
		const press = new Subject<void>()
		const double = collect(press.pipe(multiPress(2, 300)))

		press.next()
		vi.advanceTimersByTime(400)
		press.next()
		expect(double.values).toHaveLength(0)
		vi.advanceTimersByTime(200)
		press.next()
		expect(double.values).toHaveLength(1)

		// A third is the first of the next pair, not another double.
		vi.advanceTimersByTime(100)
		press.next()
		expect(double.values).toHaveLength(1)
		vi.advanceTimersByTime(100)
		press.next()
		expect(double.values).toHaveLength(2)
	})
})

describe('lerp and tween', () => {
	it('lerp eases towards the latest value, a frame at a time, and ends on it', () => {
		const dom = installDom()
		const value = new Subject<number>()
		const eased = collect(value.pipe(lerp((a: number, b: number, t: number) => a + (b - a) * t, 0.5, 0.01)))

		value.next(0)
		value.next(100)
		for (let i = 0; i < 20; i++) dom.frame()

		expect(eased.values.at(-1)).toBe(100)
		const rising = eased.values.slice(1)
		expect(rising).toEqual([...rising].sort((a, b) => a - b))
		expect(rising.length).toBeGreaterThan(3)

		// Nothing more once it is there.
		const settled = eased.values.length
		dom.frame()
		expect(eased.values).toHaveLength(settled)
	})

	it('tween goes from the last value to the latest over a set time', () => {
		const dom = installDom()
		const value = new Subject<number>()
		const eased = collect(value.pipe(tween((a: number, b: number, t: number) => a + (b - a) * t, 100)))

		value.next(0)
		value.next(10)
		vi.advanceTimersByTime(50)
		dom.frame()
		expect(eased.values.at(-1)).toBe(5)
		vi.advanceTimersByTime(60)
		dom.frame()
		expect(eased.values.at(-1)).toBe(10)
	})
})

describe('combinators', () => {
	it('merge and combineLatest join the glyphs of what they are of', () => {
		const a = withGlyph(new Subject<number>(), ['A'])
		const b = withGlyph(new Subject<number>(), ['B'])
		expect(merge(a, b).glyph).toEqual(['A', ', ', 'B'])

		const both = collect(combineLatest([a, b]))
		a.next(1)
		b.next(2)
		a.next(3)
		expect(both.values).toEqual([[1, 2], [3, 2]])
	})

	it('cascade is on when what it is of was pressed in order', () => {
		const a = new Subject<boolean>()
		const b = new Subject<boolean>()
		const on = collect(cascade(a, b))

		b.next(true)
		a.next(true)
		expect(on.values).toEqual([])
		b.next(false)
		b.next(true)
		expect(on.values).toEqual([true])
		b.next(false)
		expect(on.values).toEqual([true, false])
	})

	it('sequence bangs for what fires in turn', () => {
		const g = withGlyph(new Subject<void>(), ['G'])
		const t = withGlyph(new Subject<void>(), ['T'])
		const went = collect(sequence([g, t], 500))
		expect(sequence([g, t]).glyph).toEqual(['G', ' → ', 'T'])

		t.next()
		g.next()
		t.next()
		expect(went.values).toHaveLength(1)

		// Too late, and out of turn.
		g.next()
		vi.advanceTimersByTime(600)
		t.next()
		expect(went.values).toHaveLength(1)
		g.next()
		g.next()
		t.next()
		expect(went.values).toHaveLength(2)
	})

	it('sequence takes the same source twice, as a key pressed twice', () => {
		const g = new Subject<void>()
		const d = new Subject<void>()
		const went = collect(sequence([g, g, d]))

		g.next()
		d.next()
		expect(went.values).toHaveLength(0)
		g.next()
		g.next()
		d.next()
		expect(went.values).toHaveLength(1)
		expect(g.observed).toBe(true)
		went.stop()
		expect([g.observed, d.observed]).toEqual([false, false])
	})
})
