# TILT — a marble run

A small 3D browser game. One mechanic: **tilt the board and roll the steel ball to the ring.**
The pits swallow you; the coins are optional.

- 5 boards, 7×7 to 15×15, pit density climbing 16% → 20%
- keyboard (WASD / arrows), touch drag, `R` to restart
- per-board best times in localStorage, level retries after a fall
- no build step, no dependencies at runtime, no CDN: `vendor/` holds three.js r188 (MIT)

## Files

| file | what it is |
| --- | --- |
| `index.html` | shell + HUD + overlay |
| `main.js` | scene, physics, input, level flow |
| `layout.js` | level generation (pure: grid + pits + coins, BFS repair keeps the goal reachable) |
| `test_layout.mjs` | headless checks over the generator (`node test_layout.mjs`) |
| `vendor/` | three.js r188 `three.module.js` + `three.core.js` + licence |

## Run it

Any static server, e.g. `python3 -m http.server 8123` then open <http://127.0.0.1:8123/>.
(ES modules need http://, not file://.)

## Physics

Deliberately not an engine. A ball on a flat board is a position and a velocity:

```
v += tilt * ACCEL * dt          ACCEL = 15 units/s²
v *= exp(-DAMP * dt)            DAMP  = 2.0  (friction, frame-rate independent)
clamp |v| ≤ MAX_SPEED = 7.2
x += v * dt
```

The tilt comes from keys or a drag vector (clamped to the unit circle, so diagonal isn't twice as
fast). Bounces off the rim walls flip the velocity axis with restitution 0.45. A pit is decided by
looking up the tile under the ball's centre — the same grid the layout generator produced.

The ball mesh rolls by rotating around `up × velocity` by `|v|·dt / radius`, which is the
no-slip relation, so it reads as rolling rather than sliding.

## Debug hooks

`window.__TILT` exposes `info()`, `place(x,z)`, `start()`, `next()`, `restart()`, `key(code,down)`
and `tick(dt)`. They exist for headless testing: a background tab gets no `requestAnimationFrame`,
so the tests advance the simulation a frame at a time.
