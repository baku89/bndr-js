const center = [p.width / 2, p.height / 2]

// `scan` doesn't replay its seed and `combineLatest` waits for every source,
// so `startWith` seeds an initial emission — otherwise nothing draws until
// both a stick and a button have been actuated.
const pos = Gamepad.axis('left').pipe(
	map(v => vec2.scale(v, 10)),
	scan(vec2.add, center),
	startWith(center)
)

const radius = merge(
	Gamepad.button('a').pipe(
		filter(Boolean),
		map(() => 2)
	),
	Gamepad.button('b').pipe(
		filter(Boolean),
		map(() => 0.5)
	)
).pipe(
	scan((v, s) => v * s, 100),
	startWith(100),
	lerp(scalar.lerp, 0.3)
)

subscribe(combineLatest([pos, radius]), ([[x, y], r]) => {
	p.circle(x, y, r)
})
