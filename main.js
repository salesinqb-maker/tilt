// TILT — a marble run.
// One mechanic: tilt the board, roll the steel ball to the ring. The pits swallow you.
// No physics engine: a ball on a plane is two numbers, and the board is a grid.
import * as THREE from './vendor/three.module.js?v=3';
import { LEVELS, buildLayout } from './layout.js?v=3';

// ---------------------------------------------------------------- tuning
const BALL_R = 0.32;
const ACCEL = 15;        // board tilt acceleration at full stick (units/s^2)
const MAX_SPEED = 7.2;
const DAMP = 2.0;        // exponential velocity damping per second
const RESTITUTION = 0.45;
const FALL_TIME = 0.75;  // seconds of falling before the respawn


// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080c);
scene.fog = new THREE.Fog(0x07080c, 22, 62);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);

const hemi = new THREE.HemisphereLight(0x9fb6ff, 0x141821, 1.15);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.0006;
scene.add(sun);

// The void under the board: what a pit looks like from above.
const voidPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 80),
  new THREE.MeshBasicMaterial({ color: 0x04050a })
);
voidPlane.rotation.x = -Math.PI / 2;
voidPlane.position.y = -2.6;
scene.add(voidPlane);

// ---------------------------------------------------------------- level state
// The rig is what actually tilts: board, walls, coins, goal and the ball all hang off it, so a
// tilt moves the world under the ball instead of faking an acceleration on a flat board.
const rig = new THREE.Group();
scene.add(rig);

let world = null;             // THREE.Group for the current level
let layout = null;
let n = 7, half = 3.5;
let levelIndex = 0;

const ball = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_R, 32, 24),
  new THREE.MeshStandardMaterial({ color: 0xe4ebf7, metalness: 0.82, roughness: 0.22 })
);
ball.castShadow = true;
rig.add(ball);

const pos = new THREE.Vector2(0, 0);   // x, z on the board
const vel = new THREE.Vector2(0, 0);
let state = 'idle';                    // idle | play | falling | won | done
let fallT = 0, levelT = 0, coinsTaken = 0, coinsTotal = 0, runT = 0;

const TILT_MAX = 0.20;        // radians of visible board tilt at full stick (~11.5 deg)
const TILT_EASE = 18;         // how fast the board catches up to the stick
const tiltCur = new THREE.Vector2(0, 0);   // eased tilt actually drawn
const tiltTarget = new THREE.Vector2(0, 0); // this frame's stick

const keys = Object.create(null);
const touch = new THREE.Vector2(0, 0);
let pointerId = null, pointerOrigin = new THREE.Vector2();

// ---------------------------------------------------------------- build a level
function disposeWorld() {
  if (!world) return;
  world.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
  });
  rig.remove(world);
  world = null;
}

function buildLevel(index) {
  disposeWorld();
  levelIndex = index;
  layout = buildLayout(LEVELS[index]);
  n = layout.n;
  half = n / 2;

  world = new THREE.Group();
  rig.add(world);

  // --- tiles as one instanced mesh, two subtle shades for a checkerboard read
  const floor = [];
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) if (!layout.grid[z][x]) floor.push([x, z]);

  const tileGeo = new THREE.BoxGeometry(0.96, 0.3, 0.96);
  const tileMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 });
  const tiles = new THREE.InstancedMesh(tileGeo, tileMat, floor.length);
  tiles.receiveShadow = true;
  const m4 = new THREE.Matrix4();
  const cA = new THREE.Color(0x2b3345), cB = new THREE.Color(0x232a39);
  floor.forEach(([x, z], i) => {
    m4.makeTranslation(x - half + 0.5, -0.15, z - half + 0.5);
    tiles.setMatrixAt(i, m4);
    tiles.setColorAt(i, (x + z) % 2 ? cA : cB);
  });
  tiles.instanceColor.needsUpdate = true;
  world.add(tiles);

  // --- rim walls so the ball bounces instead of leaving the world
  const rim = new THREE.MeshStandardMaterial({ color: 0x39445c, roughness: 0.75, metalness: 0.1 });
  const t = 0.25, h = 0.62, len = n + t;
  const mk = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rim);
    m.position.set(x, h / 2 - 0.3, z);
    m.castShadow = true; m.receiveShadow = true;
    world.add(m);
  };
  mk(len, t, 0, -half - t / 2);
  mk(len, t, 0, half + t / 2);
  mk(t, len, -half - t / 2, 0);
  mk(t, len, half + t / 2, 0);

  // --- goal ring
  const goal = new THREE.Mesh(
    new THREE.TorusGeometry(0.34, 0.07, 12, 32),
    new THREE.MeshStandardMaterial({ color: 0xe7b34a, emissive: 0xe7b34a, emissiveIntensity: 1.6, roughness: 0.4 })
  );
  goal.rotation.x = -Math.PI / 2;
  goal.position.set(layout.goal.x - half + 0.5, 0.06, layout.goal.z - half + 0.5);
  world.add(goal);
  world.userData.goal = goal;

  // --- coins
  coinsTotal = layout.coins.length;
  coinsTaken = 0;
  const coinGeo = new THREE.OctahedronGeometry(0.17, 0);
  const coinMat = new THREE.MeshStandardMaterial({
    color: 0xf2c14e, emissive: 0x8a5a12, emissiveIntensity: 0.8, metalness: 0.7, roughness: 0.3
  });
  world.userData.coins = layout.coins.map(c => {
    const m = new THREE.Mesh(coinGeo, coinMat);
    m.position.set(c.x - half + 0.5, 0.42, c.z - half + 0.5);
    m.castShadow = true;
    world.add(m);
    return m;
  });

  // --- camera framing + sun shadow box for this board size
  // Board size sets the landscape framing; a portrait phone needs more distance so the board's
  // left and right edges stay inside the narrow horizontal FOV.
  const fv = camera.fov * Math.PI / 180;
  const distV = n * 1.85 + 3.4;
  const distH = (n / 2 + 0.7) / (Math.tan(fv / 2) * camera.aspect) * 1.08;
  const dist = Math.max(distV, distH);
  camera.position.set(0, dist * 0.8, dist * 0.64);
  camera.lookAt(0, 0, 0.25);
  const s = n * 0.75 + 2;
  sun.position.set(s * 0.55, s * 1.5, s * 0.75);
  sun.target.position.set(0, 0, 0);
  scene.add(sun.target);
  const c = sun.shadow.camera;
  c.left = -s; c.right = s; c.top = s; c.bottom = -s; c.near = 1; c.far = s * 6;
  c.updateProjectionMatrix();

  voidPlane.position.y = -2.6;

  respawn();
  levelT = 0;
  state = 'play';
  syncHud();
}

function respawn() {
  pos.set(layout.start.x - half + 0.5, layout.start.z - half + 0.5);
  vel.set(0, 0);
  tiltTarget.set(0, 0);
  fallT = 0;
  ball.position.set(pos.x, BALL_R, pos.y);
  ball.rotation.set(0, 0, 0);
  ball.visible = true;
  state = 'play';
}

// ---------------------------------------------------------------- sound (no assets)
let actx = null, muted = false;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ } }
  if (actx && actx.state === 'suspended') actx.resume();
  return actx;
}
function blip(freq, dur = 0.09, type = 'sine', gain = 0.05, slideTo = null) {
  if (muted) return;
  const a = audio(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
  g.gain.value = gain;
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  o.connect(g).connect(a.destination);
  o.start(); o.stop(a.currentTime + dur);
}
const sfx = {
  coin: () => { blip(880, 0.07, 'triangle', 0.05); setTimeout(() => blip(1320, 0.09, 'triangle', 0.04), 60); },
  fall: () => blip(320, 0.5, 'sawtooth', 0.05, 60),
  goal: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => blip(f, 0.16, 'sine', 0.05), i * 80)); },
  bump: (v) => blip(160 + v * 40, 0.05, 'square', 0.02),
};

// ---------------------------------------------------------------- HUD
const el = {
  lvl: document.getElementById('hLvl'), time: document.getElementById('hTime'),
  coins: document.getElementById('hCoins'), best: document.getElementById('hBest'),
  overlay: document.getElementById('overlay'), ovTitle: document.getElementById('ovTitle'),
  ovText: document.getElementById('ovText'), ovBtn: document.getElementById('ovBtn'),
  mute: document.getElementById('mute'),
};
const fmtT = t => t.toFixed(1);
function bestKey(i) { return 'tilt.best.' + i; }
function getBest(i) { const v = localStorage.getItem(bestKey(i)); return v ? Number(v) : null; }
function syncHud() {
  el.lvl.textContent = (levelIndex + 1) + '/' + LEVELS.length;
  el.coins.textContent = coinsTaken + '/' + coinsTotal;
  const b = getBest(levelIndex);
  el.best.textContent = b ? fmtT(b) + 's' : '—';
}
function showOverlay(title, text, btn) {
  el.ovTitle.innerHTML = title; el.ovText.textContent = text;
  el.ovBtn.textContent = btn; el.overlay.classList.add('on');
}
function hideOverlay() { el.overlay.classList.remove('on'); }

// ---------------------------------------------------------------- input
addEventListener('keydown', e => {
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'KeyR' && (state === 'play' || state === 'falling')) respawn();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

renderer.domElement.addEventListener('pointerdown', e => {
  if (pointerId !== null) return;
  pointerId = e.pointerId;
  pointerOrigin.set(e.clientX, e.clientY);
  renderer.domElement.setPointerCapture(e.pointerId);
  audio();
});
renderer.domElement.addEventListener('pointermove', e => {
  if (pointerId !== e.pointerId) return;
  const dx = (e.clientX - pointerOrigin.x) / 62;
  const dy = (e.clientY - pointerOrigin.y) / 62;
  touch.set(Math.max(-1, Math.min(1, dx)), Math.max(-1, Math.min(1, dy)));
});
const endPointer = e => {
  if (pointerId !== e.pointerId) return;
  pointerId = null; touch.set(0, 0);
};
renderer.domElement.addEventListener('pointerup', endPointer);
renderer.domElement.addEventListener('pointercancel', endPointer);

el.mute.addEventListener('click', () => {
  muted = !muted;
  el.mute.textContent = muted ? '♪ off' : '♪ on';
});

// ---------------------------------------------------------------- flow
function startGame() {
  hideOverlay();
  runT = 0;
  buildLevel(0);
  audio();
}

let wonT = 0, wonBest = false, wonTime = 0;

function winLevel() {
  if (state !== 'play') return;
  state = 'won';
  wonT = 0;
  wonTime = levelT;
  sfx.goal();
  const best = getBest(levelIndex);
  wonBest = best === null || levelT < best;
  if (wonBest) localStorage.setItem(bestKey(levelIndex), String(levelT));
}

// The moment of winning is held for a beat before the next board — that countdown runs on game
// time in step(), not on setTimeout: a background tab throttles timers and the game would hang.
function advanceAfterWin(dt) {
  wonT += dt;
  if (wonT < 0.62) return;
  if (levelIndex === LEVELS.length - 1) {
    state = 'done';
    showOverlay('Run <em>complete</em>',
      'All ' + LEVELS.length + ' boards cleared in ' + fmtT(runT) + 's. ' +
      (wonBest ? 'New best on the last board: ' + fmtT(wonTime) + 's.' : ''), 'Play again');
  } else {
    buildLevel(levelIndex + 1);
  }
}

function startFall() {
  state = 'falling';
  fallT = 0;
  sfx.fall();
  vel.multiplyScalar(0.35);
}

el.ovBtn.addEventListener('click', () => {
  if (state === 'done') { levelIndex = 0; startGame(); }
  else startGame();
});

// ---------------------------------------------------------------- physics + loop
const clock = new THREE.Clock();
const up = new THREE.Vector3(0, 1, 0);
const axis = new THREE.Vector3();

function step(dt) {
  if (state === 'play') {
    levelT += dt; runT += dt;

    let ax = 0, az = 0;
    if (keys.KeyA || keys.ArrowLeft) ax -= 1;
    if (keys.KeyD || keys.ArrowRight) ax += 1;
    if (keys.KeyW || keys.ArrowUp) az -= 1;
    if (keys.KeyS || keys.ArrowDown) az += 1;
    ax += touch.x; az += touch.y;
    const mag = Math.hypot(ax, az);
    if (mag > 1) { ax /= mag; az /= mag; }
    tiltTarget.set(ax, az);

    vel.x += ax * ACCEL * dt;
    vel.y += az * ACCEL * dt;
    const d = Math.exp(-DAMP * dt);
    vel.multiplyScalar(d);
    const sp = vel.length();
    if (sp > MAX_SPEED) vel.multiplyScalar(MAX_SPEED / sp);

    pos.x += vel.x * dt;
    pos.y += vel.y * dt;

    // rim bounce
    const bound = half - 0.125 - BALL_R;
    if (pos.x > bound) { pos.x = bound; if (vel.x > 0) { sfx.bump(Math.abs(vel.x)); vel.x *= -RESTITUTION; } }
    if (pos.x < -bound) { pos.x = -bound; if (vel.x < 0) { sfx.bump(Math.abs(vel.x)); vel.x *= -RESTITUTION; } }
    if (pos.y > bound) { pos.y = bound; if (vel.y > 0) { sfx.bump(Math.abs(vel.y)); vel.y *= -RESTITUTION; } }
    if (pos.y < -bound) { pos.y = -bound; if (vel.y < 0) { sfx.bump(Math.abs(vel.y)); vel.y *= -RESTITUTION; } }

    // rolled into a pit?
    const gx = Math.floor(pos.x + half), gz = Math.floor(pos.y + half);
    if (layout.grid[gz] && layout.grid[gz][gx] === 1) startFall();

    // coins
    layout.coins.forEach((c, i) => {
      if (c.taken) return;
      const cx = c.x - half + 0.5, cz = c.z - half + 0.5;
      if ((pos.x - cx) ** 2 + (pos.y - cz) ** 2 < 0.42 * 0.42) {
        c.taken = true; coinsTaken++;
        const mesh = world.userData.coins[i];
        if (mesh) mesh.visible = false;
        sfx.coin(); syncHud();
      }
    });

    // goal ring
    const gxw = layout.goal.x - half + 0.5, gzw = layout.goal.z - half + 0.5;
    if ((pos.x - gxw) ** 2 + (pos.y - gzw) ** 2 < 0.44 * 0.44) winLevel();

    // roll the mesh
    ball.position.set(pos.x, BALL_R, pos.y);
    if (sp > 0.001) {
      axis.set(vel.y, 0, -vel.x).normalize();      // up × velocity
      ball.rotateOnWorldAxis(axis, (sp * dt) / BALL_R);
    }
  } else if (state === 'falling') {
    levelT += dt; runT += dt;
    fallT += dt;
    ball.position.y -= (5 + fallT * 16) * dt;
    pos.addScaledVector(vel, dt);
    ball.position.x = pos.x; ball.position.z = pos.y;
    if (fallT > FALL_TIME) respawn();
  } else if (state === 'won') {
    levelT += dt; runT += dt;
    advanceAfterWin(dt);
  }

  // The board rocks with the stick — eased, and it settles flat when nothing is held (also
  // while falling / won, where tiltTarget is zeroed below).
  if (state !== 'play') tiltTarget.set(0, 0);
  tiltCur.lerp(tiltTarget, 1 - Math.exp(-TILT_EASE * dt));
  rig.rotation.z = -tiltCur.x * TILT_MAX;    // +x stick drops the +x edge
  rig.rotation.x = tiltCur.y * TILT_MAX;     // +z stick drops the +z edge
  camera.rotation.z = tiltCur.x * TILT_MAX * 0.45;   // the eye leans too, or the plane reads flat

  // gentle idle animation for coins + goal
  if (world) {
    world.userData.coins?.forEach((m, i) => {
      if (!m.visible) return;
      m.rotation.y += dt * 2.4;
      m.position.y = 0.42 + Math.sin(performance.now() / 420 + i) * 0.05;
    });
    const g = world.userData.goal;
    if (g) {
      const s = 1 + Math.sin(performance.now() / 300) * 0.06;
      g.scale.set(s, s, s);
      g.rotation.z += dt * 0.8;
    }
  }
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  step(dt);
  renderer.render(scene, camera);
  if (state === 'play') el.time.textContent = fmtT(levelT);
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- boot
buildLevel(0);
state = 'idle';
showOverlay('TILT', 'Tilt the board. Roll the ball to the ring. Do not fall in.', 'Start');

// Debug hooks for headless checks (harmless in play): read state, inject keys, skip level.
window.__TILT = {
  info: () => ({
    level: levelIndex, state, n, coinsTaken, coinsTotal, levelT, runT,
    pos: { x: pos.x, z: pos.y }, vel: { x: vel.x, z: vel.y },
    pits: layout.grid.flat().filter(v => v === 1).length,
    goal: layout.goal, start: layout.start,
    ball: { x: ball.position.x, y: ball.position.y, z: ball.position.z },
    tilt: { x: rig.rotation.x, z: rig.rotation.z },
  }),
  key: (code, down) => { keys[code] = !!down; },
  next: () => buildLevel(Math.min(levelIndex + 1, LEVELS.length - 1)),
  restart: () => respawn(),
  layout: () => layout,
  // test helpers: drop the ball on a tile (or on the goal) without walking it there
  place: (x, z) => { pos.set(x - half + 0.5, z - half + 0.5); vel.set(0, 0); },
  start: () => startGame(),
  cornersInView: () => {
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    let maxX = 0, maxY = 0;
    const v = new THREE.Vector3();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      v.set(sx * (half + 0.35), 0, sz * (half + 0.35)).project(camera);
      maxX = Math.max(maxX, Math.abs(v.x));
      maxY = Math.max(maxY, Math.abs(v.y));
    }
    return { maxX: +maxX.toFixed(3), maxY: +maxY.toFixed(3), fitsX: maxX <= 1, fitsY: maxY <= 1 };
  },
  // drive one frame by hand: a hidden tab (headless, background) gets no rAF, so tests need
  // to advance the simulation themselves
  tick: (dt) => { step(dt); renderer.render(scene, camera); if (state === 'play') el.time.textContent = fmtT(levelT); },
};
