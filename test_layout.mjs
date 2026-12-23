// Headless checks on the level generator — the same module the browser imports.
import { LEVELS, buildLayout, routeExists } from './layout.js';

let fail = 0;
const ok = (name, cond, extra = '') => {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  ' + extra : ''));
  if (!cond) fail++;
};

for (let i = 0; i < LEVELS.length; i++) {
  const cfg = LEVELS[i];
  const L = buildLayout(cfg);
  const n = L.n;
  const pits = L.grid.flat().filter(v => v === 1).length;

  ok(`L${i + 1} grid is ${n}x${n}`, L.grid.length === n && L.grid.every(r => r.length === n));
  ok(`L${i + 1} start + goal solid`, L.grid[0][0] === 0 && L.grid[n - 1][n - 1] === 0);
  ok(`L${i + 1} goal reachable (independent flood fill)`, routeExists(L.grid, n));
  ok(`L${i + 1} pit density within ±0.06 of ${cfg.pits}`,
     Math.abs(pits / (n * n) - cfg.pits) <= 0.06, `${(pits / (n * n) * 100).toFixed(1)}% pits (${pits}/${n * n})`);
  ok(`L${i + 1} has enough pits to matter`, pits >= 4, `${pits} pits`);
  ok(`L${i + 1} coins on solid ground`,
     L.coins.every(c => L.grid[c.z][c.x] === 0));
  ok(`L${i + 1} coins not on start/goal`,
     L.coins.every(c => !(c.x === 0 && c.z === 0) && !(c.x === n - 1 && c.z === n - 1)));
  ok(`L${i + 1} coins unique`,
     new Set(L.coins.map(c => c.z * n + c.x)).size === L.coins.length);
  ok(`L${i + 1} coin count sane`, L.coins.length >= 4 && L.coins.length <= 14, `${L.coins.length} coins`);
  console.log(`      L${i + 1}: ${n}x${n}, pits ${pits}, coins ${L.coins.length}, repaired=${L.repaired}`);
}

// determinism: same seed -> identical layout
const a = buildLayout(LEVELS[2]), b = buildLayout(LEVELS[2]);
ok('deterministic layout', JSON.stringify(a.grid) === JSON.stringify(b.grid));
ok('deterministic coins',
   JSON.stringify(a.coins.map(c => [c.x, c.z])) === JSON.stringify(b.coins.map(c => [c.x, c.z])));

// the repair path itself: force a walled-off board and confirm carveRoute reconnects it
{
  const n = 7;
  const walled = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let x = 0; x < n; x++) walled[3][x] = 1;          // full wall across the middle
  const before = routeExists(walled, n);
  const { carveRoute } = await import('./layout.js');
  carveRoute(walled, n);
  const after = routeExists(walled, n);
  ok('walled board is unreachable before repair', before === false);
  ok('carveRoute reconnects a walled board', after === true);
}

// scan many seeds: the generator must never emit an unreachable goal
{
  let bad = 0, densities = [];
  for (let s = 0; s < 200; s++) {
    const L = buildLayout({ size: 11, pits: 0.16, seed: s });
    if (!routeExists(L.grid, 11)) bad++;
    densities.push(L.grid.flat().filter(v => v === 1).length / 121);
  }
  ok('200 seeds, zero unreachable goals', bad === 0, `${bad} bad`);
  const avg = densities.reduce((x, y) => x + y, 0) / densities.length;
  ok('average density close to target 0.16', Math.abs(avg - 0.16) < 0.04, avg.toFixed(3));
}

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILURES`);
process.exit(fail === 0 ? 0 : 1);
