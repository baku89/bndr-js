import {defer, Observable, share} from 'rxjs'
import {distinctUntilChanged, filter, map, startWith} from 'rxjs/operators'

import {GlyphedObservable, Glyphs, withGlyph} from './types.js'
import {singleton} from './utils.js'

/** The three bytes of a MIDI message: status, and two of data. */
export type MIDIData = [number, number, number]

/** A MIDI message, read as what it says. `channel` is 0–15. */
export type MidiMessage =
	| {type: 'noteon'; channel: number; note: number; velocity: number}
	| {type: 'noteoff'; channel: number; note: number; velocity: number}
	| {type: 'controlchange'; channel: number; controller: number; value: number}
	| {type: 'programchange'; channel: number; program: number}
	| {type: 'pitchbend'; channel: number; value: number}
	| {type: 'aftertouch'; channel: number; note: number | null; pressure: number}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** What a note number is called, with middle C (60) as `C4`. */
export function noteName(note: number): string {
	return `${NOTE_NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`
}

/** Whether this browser can listen to MIDI devices at all. */
export function supported(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		typeof navigator.requestMIDIAccess === 'function'
	)
}

/**
 * What a message says, or null for one that is not of a channel (clock,
 * system exclusive) or is cut short.
 */
export function parse([status, data1 = 0, data2 = 0]: readonly number[]): MidiMessage | null {
	if (status === undefined || status < 0x80 || status >= 0xf0) return null
	const channel = status & 0x0f
	switch (status & 0xf0) {
		case 0x80:
			return {type: 'noteoff', channel, note: data1, velocity: data2}
		case 0x90:
			// A note-on with no velocity is how many devices say note-off.
			return data2 === 0
				? {type: 'noteoff', channel, note: data1, velocity: 0}
				: {type: 'noteon', channel, note: data1, velocity: data2}
		case 0xa0:
			return {type: 'aftertouch', channel, note: data1, pressure: data2}
		case 0xb0:
			return {type: 'controlchange', channel, controller: data1, value: data2}
		case 0xc0:
			return {type: 'programchange', channel, program: data1}
		case 0xd0:
			return {type: 'aftertouch', channel, note: null, pressure: data1}
		case 0xe0:
			// 14 bits, with 8192 in the middle: from -1 to 1.
			return {
				type: 'pitchbend',
				channel,
				value: Math.max(-1, ((data2 << 7) | data1) / 8192 - 1),
			}
	}
	return null
}

function events(): Observable<MIDIData> {
	return singleton('midi', createEvents)
}

function createEvents(): Observable<MIDIData> {
	return new Observable<MIDIData>(sub => {
		// Where MIDI cannot be listened to, or the user does not allow it, a
		// source is only silent: it is often merged with a key or a button
		// that does the same, and an error here would end those as well.
		if (!supported()) return

		let stopped = false
		let cleanup = () => undefined as void

		navigator.requestMIDIAccess().then(
			midi => {
				if (stopped) return

				const listening = new Map<MIDIInput, (e: MIDIMessageEvent) => void>()

				const listen = (input: MIDIInput) => {
					if (listening.has(input)) return
					const handler = (e: MIDIMessageEvent) => {
						if (!e.data || e.data.length === 0) return
						const [status, data1 = 0, data2 = 0] = e.data
						sub.next([status, data1, data2])
					}
					input.addEventListener('midimessage', handler)
					listening.set(input, handler)
				}

				const sync = () => {
					// A device plugged in later is listened to as those that
					// were there from the start are.
					midi.inputs.forEach(input => {
						if (input.state !== 'disconnected') listen(input)
					})
					for (const [input, handler] of listening) {
						if (input.state === 'disconnected') {
							input.removeEventListener('midimessage', handler)
							listening.delete(input)
						}
					}
				}

				sync()
				midi.addEventListener('statechange', sync)

				cleanup = () => {
					midi.removeEventListener('statechange', sync)
					for (const [input, handler] of listening) {
						input.removeEventListener('midimessage', handler)
					}
					listening.clear()
				}
			},
			() => undefined
		)

		return () => {
			stopped = true
			cleanup()
		}
	}).pipe(share())
}

const ICON: Glyphs = [{type: 'iconify', icon: 'mdi:piano'}]

/** Every message, as its three bytes. */
export function all(): GlyphedObservable<MIDIData> {
	return withGlyph(events(), ICON)
}

/** Every message of a channel, read as what it says. */
export function messages(): GlyphedObservable<MidiMessage> {
	const obs = events().pipe(
		map(parse),
		filter((m): m is MidiMessage => m !== null)
	)
	return withGlyph(obs, ICON)
}

/**
 * The value (0–127) of a controller, each time it is moved: a knob or a
 * fader, as control change `controller` on `channel`.
 */
export function controlChange(
	channel: number,
	controller: number
): GlyphedObservable<number> {
	const obs = messages().pipe(
		filter(
			m =>
				m.type === 'controlchange' &&
				m.channel === channel &&
				m.controller === controller
		),
		map(m => (m as Extract<MidiMessage, {type: 'controlchange'}>).value)
	)
	return withGlyph(obs, [...ICON, `CC ${controller}`])
}

/**
 * The value (0–127) of control change `note` on `channel`.
 *
 * @deprecated It is a controller, not a note: use {@link controlChange}. For
 * the keys of a keyboard, see {@link noteOn}, {@link noteOff} and {@link pressed}.
 */
export function note(channel: number, note: number): GlyphedObservable<number> {
	return controlChange(channel, note)
}

function isNote(
	m: MidiMessage,
	type: 'noteon' | 'noteoff',
	channel?: number | null,
	note?: number | null
): m is Extract<MidiMessage, {type: 'noteon' | 'noteoff'}> {
	return (
		m.type === type &&
		(channel === undefined || channel === null || m.channel === channel) &&
		(note === undefined || note === null || m.note === note)
	)
}

function noteGlyph(note?: number | null): Glyphs {
	return note === undefined || note === null ? ICON : [...ICON, noteName(note)]
}

/**
 * Each time a key goes down, with how hard (1–127): any key of any channel,
 * or only those of `channel`, or only `note` of it.
 */
export function noteOn(
	channel?: number | null,
	note?: number | null
): GlyphedObservable<{channel: number; note: number; velocity: number}> {
	const obs = messages().pipe(
		filter(m => isNote(m, 'noteon', channel, note)),
		map(m => {
			const {channel, note, velocity} = m as Extract<MidiMessage, {type: 'noteon'}>
			return {channel, note, velocity}
		})
	)
	return withGlyph(obs, noteGlyph(note))
}

/** Each time a key goes up, as {@link noteOn} is for it going down. */
export function noteOff(
	channel?: number | null,
	note?: number | null
): GlyphedObservable<{channel: number; note: number; velocity: number}> {
	const obs = messages().pipe(
		filter(m => isNote(m, 'noteoff', channel, note)),
		map(m => {
			const {channel, note, velocity} = m as Extract<MidiMessage, {type: 'noteoff'}>
			return {channel, note, velocity}
		})
	)
	return withGlyph(obs, noteGlyph(note))
}

/**
 * Emits `true` while the key `note` of `channel` is held, `false` otherwise.
 * A state, so each subscriber is told `false` at once: what it gates works
 * from the start. For the moment it goes down, pipe it through `rising()`.
 */
export function pressed(channel: number, note: number): GlyphedObservable<boolean> {
	const obs = defer(() =>
		messages().pipe(
			filter(
				m => isNote(m, 'noteon', channel, note) || isNote(m, 'noteoff', channel, note)
			),
			map(m => m.type === 'noteon'),
			startWith(false),
			distinctUntilChanged()
		)
	)
	return withGlyph(obs, noteGlyph(note))
}

/** How far the pitch wheel of `channel` is bent, from -1 to 1. */
export function pitchBend(channel: number): GlyphedObservable<number> {
	const obs = messages().pipe(
		filter(m => m.type === 'pitchbend' && m.channel === channel),
		map(m => (m as Extract<MidiMessage, {type: 'pitchbend'}>).value)
	)
	return withGlyph(obs, [...ICON, 'Pitch'])
}

/** The program `channel` is changed to, each time it is. */
export function programChange(channel: number): GlyphedObservable<number> {
	const obs = messages().pipe(
		filter(m => m.type === 'programchange' && m.channel === channel),
		map(m => (m as Extract<MidiMessage, {type: 'programchange'}>).program)
	)
	return withGlyph(obs, [...ICON, 'Program'])
}

/** The glyphs of a note or a controller, as a source made from it would carry. */
export function glyph(kind: 'note' | 'cc', number: number): Glyphs {
	return kind === 'note' ? noteGlyph(number) : [...ICON, `CC ${number}`]
}
