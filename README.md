<div align="center">

  <img src="./docs/.vuepress/public/logo.svg" width="200" />

  <h1>@qnu/io</h1>
  <p>🖱️ ⌇ ⌨️ ⌇ 🎹 ⌇ 🎮 ⌇ 🖊️ ⌇ 👆</p>

  <img src="./screenshot.gif" />

<a href="https://baku89.github.io/bndr-js/">Doc</a> ⌇ <a href="https://baku89.github.io/bndr-js/sandbox">Sandbox</a> ⌇ <a href="https://baku89.github.io/bndr-js/api/">API</a> ⌇ <a href="https://github.com/sponsors/baku89">Become a Sponsor</a>

<p>
  <a href="https://www.npmjs.org/package/@qnu/io">
    <img src="https://img.shields.io/npm/v/@qnu/io.svg?style=flat-square" alt="npm version">
  </a>
  <a href="http://spdx.org/licenses/MIT">
    <img src="https://img.shields.io/npm/l/@qnu/io.svg?style=flat-square" alt="npm licence">
  </a>
</p>

</div>

**@qnu/io** is an [RxJS](https://rxjs.dev/)-based library for composing user-input streams from devices such as mice🖱️, styluses🖊️, touch inputs👆, keyboards⌨️, [MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API) controllers🎹, and [gamepads](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API)🎮. It provides device sources as plain RxJS Observables, plus a few input-specific operators and combinators that the standard RxJS library doesn't cover. Developed and maintained by [Baku Hashimoto](https://baku89.com).

Potential use cases:

- ⚡️ Associating user inputs with arbitrary triggers for VJing
- 🎨 Introducing manual operations in generative art

## Supported devices

- 👆 Pointer (mouse, stylus, touch) — all `PointerEvent` parameters (pressure, tilt, multi-touch)
- ⌨️ Keyboard
- 🎹 MIDI — notes, control changes, pitch bend, devices plugged in later
- 🎮 Gamepad — vendor-specific button names (JoyCon, PS5, Xbox)

## Install

```sh
npm install @qnu/io rxjs
```

`rxjs` is a peer dependency — install it alongside.

## Example

```ts
import {Keyboard, Pointer, Gamepad, Midi} from '@qnu/io'
import {merge, cascade} from '@qnu/io/combinators'
import {rising, lerp} from '@qnu/io/operators'
import {throttleTime} from 'rxjs'
import {vec2} from 'linearly'

// Each device exposes pipeable Observables.
Pointer.pressed().subscribe(pressed =>
	console.log('Pointer %s', pressed ? 'pressed' : 'released')
)

// Smooth a pointer position with rAF-based lerp.
Pointer.position()
	.pipe(lerp(vec2.lerp, 0.1))
	.subscribe(([x, y]) => console.log('Pointer moved: [%f, %f]', x, y))

// Keyboard shortcuts.
Keyboard.shortcut('shift+c').subscribe(() => console.log('shift+c'))
Keyboard.pressed('a').subscribe(p => console.log(`Key 'a' ${p ? 'down' : 'up'}`))

// A MIDI knob (control change 7 on channel 0), and a key of a MIDI keyboard.
Midi.controlChange(0, 7).subscribe(v => console.log('CC 7: %d', v))
Midi.noteOn(0, 60).subscribe(({velocity}) => console.log('C4: %d', velocity))

// Gamepad analog stick.
Gamepad.axis('left').subscribe(([x, y]) => console.log('Left stick: [%f, %f]', x, y))

// Mix bang sources, preserving the glyph metadata for visualization UIs.
merge(Keyboard.shortcut('cmd+s'), Gamepad.button('a').pipe(rising())).subscribe(save)
cascade(
	Keyboard.pressed('a'),
	Keyboard.pressed('b'),
	Keyboard.pressed('c'),
).subscribe(t => console.log(t ? 'a → b → c held' : 'released'))

// Mix freely with standard RxJS operators.
Keyboard.shortcut('cmd+s')
	.pipe(throttleTime(500))
	.subscribe(save)
```

## State and events

A source is either a **state** (`Keyboard.pressed`, `Keyboard.held`, `Pointer.pressed`, `Pointer.pointerCount`, `Gamepad.button`, `Gamepad.devices`, `Midi.pressed`) or an **event** (`Keyboard.shortcut`, `Pointer.down`, `Midi.noteOn`, …). A state tells each subscriber how it stands right when it subscribes, then each change, so anything gated by it works from the start — and again after resubscribing, as on a hot reload. `rising()` and `falling()` turn a state into events, and take the first value only as where it starts: a key already held when you subscribe does not count as pressed.

```ts
import {autoRepeat, gate, multiPress, rising, toggle} from '@qnu/io/operators'
import {sequence} from '@qnu/io/combinators'

// Pan with the wheel, unless Option is held.
Pointer.scroll().pipe(gate(Keyboard.pressed('option'), {invert: true}))

// Nudge once when tapped, and keep nudging while held.
Gamepad.button('right').pipe(autoRepeat(50, 400)).subscribe(nudge)

// A double press, a toggle, and keys pressed in turn.
Keyboard.shortcut('space').pipe(multiPress(2, 300)).subscribe(reset)
Keyboard.shortcut('g').pipe(toggle()).subscribe(showGrid)
sequence([Keyboard.shortcut('g'), Keyboard.shortcut('d')]).subscribe(duplicate)

// Only the pen: where it is, and a drag of it.
const pen = Pointer.pen(canvas)
Pointer.position(pen)
Pointer.drag(pen)
```

## One keyboard per page

What listens to a device is created once per page and kept on `globalThis`, however many copies of the library a bundler ends up with (a dependency that bundles its own, a module replaced by hot reload). Two copies would otherwise each keep their own idea of which keys are held, and claim keys from one another. The listeners are removed when nothing is subscribed, and put back on the next subscription.

Shortcuts match the set of held keys exactly, so the keyboard repairs that set whenever a keyup is lost: from the modifier state of every key, pointer and wheel event, on window blur / focus and page hide, when a keyup lands in a text field or was claimed by another handler, when a native `alert` / `confirm` / `prompt` returns, and for a key that stopped repeating long ago. `Keyboard.releaseAll()` does the same by hand.

## Tree-shakable subpath imports

Each device and operator group is also published as a subpath, so bundlers can drop unused devices entirely:

```ts
import * as Keyboard from '@qnu/io/keyboard'
import {lerp} from '@qnu/io/operators'
import {merge} from '@qnu/io/combinators'
```

## Glyph metadata

Sources return a `GlyphedObservable<T>` — an `Observable<T>` with a `glyph: Glyphs` property describing the input visually. Each glyph is either an iconify reference or a text literal, so a sequence like `[⌘, "S"]` can mix iconography with letter characters. Useful for "press cmd+S to save" tooltips and command palettes. Once you `pipe()` through arbitrary RxJS operators, the glyph is dropped and the result is a plain `Observable`. The input-specific operators in `@qnu/io/operators` (`rising`, `falling`, `toggle`, `gate`, `longPress`, `autoRepeat`, `multiPress`) describe the same input as their source, so they keep its glyph. The glyph-aware combinators in `@qnu/io/combinators` (`merge`, `combineLatest`, `cascade`, `sequence`) join the glyphs of their inputs and shadow the same-named RxJS exports when both are imported. `Keyboard.glyph('cmd+s')` and `Gamepad.glyph('a')` give the glyphs without subscribing to anything.

```ts
const s = Keyboard.shortcut('cmd+s')
s.glyph // → [{type: 'iconify', icon: 'mdi:apple-keyboard-command'}, 'S']
```

## License

MIT. See the included [LICENSE file](./LICENSE).
