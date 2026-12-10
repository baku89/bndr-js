import {Subject, switchMap} from 'rxjs'
import {describe, expect, it} from 'vitest'

import {collect} from './dom'

const load = () => import('../src/detentDial.js')

/** A knob that reports what the test tells it, and keeps the feels it was given. */
class FakeDial {
	listeners = new Set<(s: any) => void>()
	sent: any[] = []
	wireProfile: any = {initialAngle: 0, profileId: 0, name: 'free'}
	on(_event: 'state', fn: (s: any) => void) {
		this.listeners.add(fn)
		return () => this.listeners.delete(fn)
	}
	async setProfile(p: any) {
		this.sent.push(p)
		this.wireProfile = p
	}
	report(
		s: Partial<{
			angle: number
			index: number
			flags: number
			pressCount: number
			profileId: number
		}>
	) {
		const full = {
			angle: 0,
			rawAngle: 0,
			velocity: 0,
			press: 0,
			index: 0,
			flags: 0,
			pressCount: 0,
			profileId: 0,
			...s,
		}
		for (const fn of this.listeners) fn(full)
	}
}

/** Like Detent Dial's params.integer: one detent per step of 0.5 rad. */
const integer = (name: string) => ({
	profile: {initialAngle: NaN, profileId: 0, name},
	toValue: (s: {index: number}) => s.index,
	fromValue: (v: number) => v * 0.5,
})

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5))

describe('a Detent Dial', () => {
	it('tells its angle, its detent, whether it is pressed, and each press', async () => {
		const D = await load()
		const dial = new FakeDial()
		const angle = collect(D.angle(dial))
		const index = collect(D.index(dial))
		const pressed = collect(D.pressed(dial))
		const press = collect(D.press(dial))
		dial.report({angle: 0.1, index: 0})
		dial.report({angle: 0.1, index: 0})
		dial.report({angle: 0.6, index: 1, flags: 1, pressCount: 1})
		dial.report({angle: 0.6, index: 1, flags: 0, pressCount: 3})
		expect(angle.values).toEqual([0.1, 0.6])
		expect(index.values).toEqual([0, 1])
		expect(pressed.values).toEqual([false, true, false])
		expect(press.values).toEqual([true, true, true])
		expect(D.pressed(dial).glyph).toContain('press')
	})

	it('plays the feel of a value while it is subscribed, and gives the old feel back after', async () => {
		const D = await load()
		const dial = new FakeDial()
		const v = collect(D.value(dial, integer('a'), 3))
		expect(dial.sent).toHaveLength(1)
		const sent = dial.sent[0]
		expect(sent.name).toBe('a')
		expect(sent.initialAngle).toBe(1.5)
		// States made under the feel from before are not read as this value.
		dial.report({index: 7, profileId: 0})
		dial.report({index: 3, profileId: sent.profileId})
		dial.report({index: 3, profileId: sent.profileId})
		dial.report({index: 4, profileId: sent.profileId})
		expect(v.values).toEqual([3, 4])
		v.stop()
		await tick()
		expect(dial.sent).toHaveLength(2)
		expect(dial.sent[1].name).toBe('free')
		expect(dial.sent[1].initialAngle).toBeNaN()
	})

	it('goes from one parameter to the next without the feel from before in between', async () => {
		const D = await load()
		const dial = new FakeDial()
		const focus = new Subject<string>()
		const v = collect(
			focus.pipe(switchMap(name => D.value(dial, integer(name))))
		)
		focus.next('a')
		focus.next('b')
		await tick()
		expect(dial.sent.map(p => p.name)).toEqual(['a', 'b'])
		const b = dial.sent[1]
		dial.report({index: 2, profileId: dial.sent[0].profileId})
		dial.report({index: 5, profileId: b.profileId})
		expect(v.values).toEqual([5])
		v.stop()
		await tick()
		expect(dial.sent.map(p => p.name)).toEqual(['a', 'b', 'free'])
	})
})
