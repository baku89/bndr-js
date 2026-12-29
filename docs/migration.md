# Migrating from bndr-js 0.x to @qnu/io

`@qnu/io` is a ground-up rebuild on top of [RxJS](https://rxjs.dev/). The old custom `Emitter` is gone; every source is now a plain RxJS `Observable`. This unlocks the entire RxJS operator ecosystem, but it means the 0.x API does not carry over directly. This page maps the old API onto the new one.

## At a glance

| 0.x (Emitter-based) | `@qnu/io` (RxJS-based) |
|---|---|
| `Bndr.pointer(el).position()` | `Pointer.position(el)` |
| `emitter.on(cb)` | `observable.subscribe(cb)` |
| `Bndr.createScope(fn)` → disposer | RxJS `Subscription` (`.unsubscribe()`) |
| `emitter.map(f).filter(g)` | `observable.pipe(map(f), filter(g))` |
| `Bndr.combine(a, b)` | `merge(a, b)` from `@qnu/io/combinators` |
| `keyboard.hotkey('cmd+s')` | `Keyboard.shortcut('cmd+s')` |
| `emitter.icon` / `IconSequence` | `observable.glyph` / `Glyphs` |

## Install

`rxjs` is now a peer dependency — install it alongside Bndr.

```sh
npm i @qnu/io rxjs
```

## Namespaces instead of device objects

0.x exposed factory functions that returned stateful device objects you called methods on. `@qnu/io` exposes a namespace per device, and each member is a free function taking the target as its first argument.

```ts
// 0.x
import * as Bndr from 'bndr-js'
const pointer = Bndr.pointer(el)
pointer.position({coordinate: 'offset'})
pointer.left.pressed({pointerCapture: true})

// @qnu/io
import {Pointer} from '@qnu/io'
Pointer.position(el, {coordinate: 'offset'})
Pointer.pressed(el, {button: 'left', pointerCapture: true})
```

The button-scoped sub-objects (`pointer.left`, `pointer.middle`, `pointer.right`) are replaced by a `button` option on `Pointer.pressed` / `Pointer.drag`.

## Subscribing and disposal

`.on()` becomes `.subscribe()`, which returns an RxJS `Subscription`. There is no global scope/`createScope` anymore — track subscriptions yourself and unsubscribe when you're done.

```ts
// 0.x
const dispose = Bndr.createScope(() => {
  Bndr.pointer(el).position().on(onMove)
})
// later: dispose()

// @qnu/io
import {Subscription} from 'rxjs'
const scope = new Subscription()
scope.add(Pointer.position(el).subscribe(onMove))
// later: scope.unsubscribe()
```

## Operators: chaining → `pipe`

Most of the old `Emitter` methods map onto standard RxJS operators. Import them from `rxjs`.

| 0.x method | `@qnu/io` equivalent |
|---|---|
| `.map(f)` | `map(f)` |
| `.filter(g)` | `filter(g)` |
| `.constant(v)` | `map(() => v)` |
| `.not()` | `map(v => !v)` |
| `.change()` | `distinctUntilChanged()` |
| `.delta(f)` | `pairwise()` + `map(([a, b]) => f(a, b))` |
| `.fold(f, init)` | `scan(f, init)` |
| `.throttle(ms)` | `throttleTime(ms)` |
| `.debounce(ms)` | `debounceTime(ms)` |
| `.delay(ms)` | `delay(ms)` |
| `.trail(n)` | `bufferCount(n, 1)` |
| `.log()` | `tap(console.log)` |
| `.down()` | `rising()` from `@qnu/io/operators` |
| `.up()` | `falling()` from `@qnu/io/operators` |
| `.lerp(...)` | `lerp(...)` from `@qnu/io/operators` |
| `.tween(...)` | `tween(...)` from `@qnu/io/operators` |
| `.longPress(ms)` | `longPress(ms)` from `@qnu/io/operators` |

Only the input-specific operators (`rising`, `falling`, `lerp`, `tween`, `longPress`) live in `@qnu/io/operators`. Everything else is plain RxJS.

```ts
// 0.x
Bndr.gamepad().button('a').down().on(jump)

// @qnu/io
import {rising} from '@qnu/io/operators'
Gamepad.button('a').pipe(rising()).subscribe(jump)
```

## Combinators

| 0.x | `@qnu/io/combinators` |
|---|---|
| `Bndr.combine(a, b)` | `merge(a, b)` |
| `Bndr.tuple(a, b)` | `combineLatest([a, b])` |
| `Bndr.cascade(a, b)` | `cascade(a, b)` |
| `Bndr.and(a, b)` | `combineLatest([a, b]).pipe(map(xs => xs.every(Boolean)))` |
| `Bndr.or(a, b)` | `combineLatest([a, b]).pipe(map(xs => xs.some(Boolean)))` |

`merge` / `combineLatest` from `@qnu/io/combinators` are glyph-preserving drop-ins for the same-named RxJS exports. `and` / `or` were dropped — compose them from `combineLatest` as above.

## Two patterns that read differently

### `.while(gate)` → `gate`

```ts
// 0.x: pass scroll through only while alt is NOT pressed
scroll.map(vec2.negate).while(altPressed.not(), false)

// @qnu/io
import {gate} from '@qnu/io/operators'
import {map} from 'rxjs'

scroll.pipe(
  map(vec2.negate),
  gate(Keyboard.pressed('option'), {invert: true})
)
```

Held states (`Keyboard.pressed`, `Pointer.pressed`, `Gamepad.button`, …) tell each subscriber how they stand at once, so `withLatestFrom` and `combineLatest` work with them from the start, with no `startWith` to seed.

### `.stash(trigger)` → sample-and-hold with `BehaviorSubject`

```ts
// 0.x: capture the latest position whenever a trigger fires; read .value
const origin = position.stash(trigger)
origin.value

// @qnu/io
import {BehaviorSubject, withLatestFrom} from 'rxjs'
import {vec2} from 'linearly'

const origin = new BehaviorSubject(vec2.zero)
trigger.pipe(withLatestFrom(position)).subscribe(([, p]) => origin.next(p))
origin.value
```

## Keyboard

- `keyboard.hotkey(combo)` is renamed to `Keyboard.shortcut(combo)`.
- The `capture` option was removed. Bndr now listens on `window` in the **bubble** phase.
- Keyboard sources ignore events whose `defaultPrevented` is already set. A modal (or any closer/earlier handler) can claim a key by calling `preventDefault()` in the capture phase, and Bndr will yield it:

```ts
modalEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault()  // Bndr's shortcut('enter') will not fire
    confirm()
  }
}, {capture: true})
```

- Events targeting an `<input>`, a `<textarea>`, a `<select>` or anything `contenteditable` are skipped: keys pressed there are text.
- A key or a shortcut can be written any way it was before (`Cmd + S`, `⌘+s`, `s+command`); `Keyboard.normalize(combo)` gives the one way it is written.
- On Apple, the Control key is `control` (`⌃`), a key of its own, and `ctrl` stays an alias of the primary modifier (Command).
- `Keyboard.held(combo)` is the held state of a shortcut, `Keyboard.pressedKeys()` the keys held as they change, and `Keyboard.glyph(combo)` its glyphs without subscribing.
- The keyboard is one per page, shared by every copy of the library, and repairs its set of held keys when a keyup is lost. See the README.

## MIDI

- `Midi.note(channel, n)` read control change `n`, not a note. It is now `Midi.controlChange(channel, controller)`; `note` remains as a deprecated alias.
- Keys of a MIDI keyboard are `Midi.noteOn(channel?, note?)`, `Midi.noteOff(channel?, note?)` and the held state `Midi.pressed(channel, note)`. `Midi.pitchBend(channel)`, `Midi.programChange(channel)` and `Midi.messages()` (every message, parsed) are there too.
- Devices plugged in later are listened to. Where MIDI is unavailable or not allowed, a source is only silent.

## Pointer

- Every function takes a stream of pointer events in place of an element, so the filters compose: `Pointer.position(Pointer.pen(el))`, `Pointer.drag(Pointer.button('right', el))`.
- A selector is looked up when subscribed to, not when the source is created.
- `drag`, `pointerCount` and `withPointerCount` keep their state per subscription.

## Gamepad

- `Gamepad.button(name)` is a held state that tells how it stands on subscribing. `Gamepad.buttons()` is every button of every pad, for capturing one.
- The sticks of a pad with no profile are `'left'` and `'right'`, as its buttons are named, and `Gamepad.axis(0)` is the stick numbered 0 rather than any stick.

## Icons → glyphs

The visual metadata attached to a source was called an `icon` (`IconSequence`). It is now a `glyph` (`Glyphs`), exposed as a property on the `GlyphedObservable` a source returns.

```ts
// 0.x
const bind = keyboard.hotkey('cmd+s')
bind.icon // IconSequence

// @qnu/io
const bind = Keyboard.shortcut('cmd+s')
bind.glyph // Glyphs
```

The shape is unchanged: a `Glyphs` is an array of either iconify references (`{type: 'iconify', icon: string}`) or plain text literals. The glyph is dropped the moment you `pipe()` through an arbitrary RxJS operator — but it survives the `@qnu/io/combinators` (`merge`, `combineLatest`, `cascade`) and the edge operators (`rising`, `falling`), which describe the same input as their source.
