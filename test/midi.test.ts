import {afterEach, describe, expect, it, vi} from 'vitest'

import {collect, FakeMidiInput, installDom} from './dom'

afterEach(() => vi.unstubAllGlobals())

const load = () => import('../src/midi.js')

/** Lets the promise of `requestMIDIAccess()` settle. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve))

describe('a MIDI message', () => {
	it('is read as what it says', async () => {
		installDom()
		const {parse, noteName} = await load()
		expect(parse([0x90, 60, 100])).toEqual({type: 'noteon', channel: 0, note: 60, velocity: 100})
		expect(parse([0x91, 60, 0])).toEqual({type: 'noteoff', channel: 1, note: 60, velocity: 0})
		expect(parse([0x80, 60, 64])).toEqual({type: 'noteoff', channel: 0, note: 60, velocity: 64})
		expect(parse([0xb2, 7, 127])).toEqual({type: 'controlchange', channel: 2, controller: 7, value: 127})
		expect(parse([0xc0, 5])).toEqual({type: 'programchange', channel: 0, program: 5})
		expect(parse([0xe0, 0, 64])).toEqual({type: 'pitchbend', channel: 0, value: 0})
		expect(parse([0xe0, 0, 0])).toEqual({type: 'pitchbend', channel: 0, value: -1})
		expect(parse([0xd0, 90])).toEqual({type: 'aftertouch', channel: 0, note: null, pressure: 90})
		expect(parse([0xf8])).toBeNull()
		expect(noteName(60)).toBe('C4')
		expect(noteName(61)).toBe('C#4')
		expect(noteName(21)).toBe('A0')
	})
})

describe('a MIDI device', () => {
	it('tells its controllers and its keys', async () => {
		const dom = installDom()
		const Midi = await load()
		const input = new FakeMidiInput()
		dom.midi.inputs.set('a', input)

		const knob = collect(Midi.controlChange(0, 7))
		const old = collect(Midi.note(0, 7))
		const key = collect(Midi.pressed(0, 60))
		const any = collect(Midi.noteOn())
		const off = collect(Midi.noteOff(0))
		const bend = collect(Midi.pitchBend(0))
		await settle()

		input.send(0xb0, 7, 64)
		input.send(0xb0, 8, 1)
		input.send(0x90, 60, 100)
		input.send(0x90, 62, 90)
		input.send(0x90, 60, 0)
		input.send(0xe0, 0, 96)

		expect(knob.values).toEqual([64])
		expect(old.values).toEqual([64])
		expect(key.values).toEqual([false, true, false])
		expect(any.values).toEqual([
			{channel: 0, note: 60, velocity: 100},
			{channel: 0, note: 62, velocity: 90},
		])
		expect(off.values).toEqual([{channel: 0, note: 60, velocity: 0}])
		expect(bend.values).toEqual([0.5])
		expect(Midi.pressed(0, 60).glyph.at(-1)).toBe('C4')
	})

	it('is listened to when it is plugged in later, and not after it is unplugged', async () => {
		const dom = installDom()
		const Midi = await load()
		const all = collect(Midi.all())
		await settle()

		const input = new FakeMidiInput()
		dom.midi.inputs.set('late', input)
		dom.midi.dispatchEvent(new Event('statechange'))
		input.send(0x90, 60, 1)
		expect(all.values).toEqual([[0x90, 60, 1]])

		input.state = 'disconnected'
		dom.midi.dispatchEvent(new Event('statechange'))
		input.send(0x90, 61, 1)
		expect(all.values).toHaveLength(1)
	})

	it('is only silent where MIDI cannot be listened to, or is not allowed', async () => {
		installDom()
		const Midi = await load()
		vi.stubGlobal('navigator', {userAgent: 'x'})
		expect(Midi.supported()).toBe(false)
		const errors: unknown[] = []
		Midi.all().subscribe({error: e => errors.push(e)})

		installDom()
		const Denied = await load()
		vi.stubGlobal('navigator', {userAgent: 'x', requestMIDIAccess: () => Promise.reject(new Error('denied'))})
		Denied.all().subscribe({error: e => errors.push(e)})
		await settle()
		expect(errors).toEqual([])
	})

	it('is let go of when nothing listens', async () => {
		const dom = installDom()
		const Midi = await load()
		const input = new FakeMidiInput()
		dom.midi.inputs.set('a', input)
		const remove = vi.spyOn(input, 'removeEventListener')

		const all = collect(Midi.all())
		await settle()
		all.stop()
		expect(remove).toHaveBeenCalledTimes(1)
	})
})
