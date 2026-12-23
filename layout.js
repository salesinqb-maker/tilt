// Level generation — pure functions, no DOM, so the same code can be run headless in node.
// A level is a square grid: 0 = floor, 1 = pit. Pits are placed at the level's density and a
// BFS repair guarantees the goal is always reachable, so the layout can be tuned by density
// alone instead of hoping a carved walk leaves room for holes.

export const LEVELS = [
  { size: 7,  pits: 0.16, seed: 1337 },
  { size: 9,  pits: 0.16, seed: 2024 },
  { size: 11, pits: 0.17, seed: 4099 },
  { size: 13, pits: 0.18, seed: 7919 },
  { size: 15, pits: 0.20, seed: 9001 },
];

export function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Flood fill over solid tiles: is the goal reachable from the start on foot?
export function routeExists(grid, n) {
  const seen = new Set([0]);
  const stack = [[0, 0]];
  while (stack.length) {
    const [x, z] = stack.pop();
    if (x === n - 1 && z === n - 1) return true;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      const k = nz * n + nx;
      if (nx < 0 || nz < 0 || nx >= n || nz >= n || seen.has(k) || grid[nz][nx] === 1) continue;
      seen.add(k);
      stack.push([nx, nz]);
    }
  }
  return false;
}

// If the pits walled the goal off, clear the pits on a shortest path (ignoring pits) to open it.
// Only cells on that one route lose their pit, so the density survives the repair.
export function carveRoute(grid, n) {
  const prev = new Map();
  const seen = new Set([0]);
  const queue = [[0, 0]];
  while (queue.length) {
    const [x, z] = queue.shift();
    if (x === n - 1 && z === n - 1) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      const k = nz * n + nx;
      if (nx < 0 || nz < 0 || nx >= n || nz >= n || seen.has(k)) continue;
      seen.add(k);
      prev.set(k, [x, z]);
      queue.push([nx, nz]);
    }
  }
  let cur = [(n - 1) * n + (n - 1)];
  let k = cur[0];
  while (prev.has(k)) {
    const [px, pz] = prev.get(k);
    grid[Math.floor(k / n)][k % n] = 0;
    k = pz * n + px;
    cur.push(k);
  }
  grid[0][0] = 0;
  return cur.length;
}

export function buildLayout(cfg) {
  const n = cfg.size;
  const rand = mulberry32(cfg.seed);
  const grid = Array.from({ length: n }, () => new Array(n).fill(0));
  const start = { x: 0, z: 0 }, goal = { x: n - 1, z: n - 1 };

  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      if ((x === start.x && z === start.z) || (x === goal.x && z === goal.z)) continue;
      grid[z][x] = rand() < cfg.pits ? 1 : 0;
    }
  }

  let repaired = false;
  if (!routeExists(grid, n)) { carveRoute(grid, n); repaired = true; }

  // coins on solid ground, never on start or goal
  const solid = [];
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      if (grid[z][x] === 1) continue;
      if ((x === start.x && z === start.z) || (x === goal.x && z === goal.z)) continue;
      solid.push([x, z]);
    }
  }
  for (let i = solid.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [solid[i], solid[j]] = [solid[j], solid[i]];
  }
  const count = Math.max(4, Math.min(14, Math.round(solid.length * 0.10)));
  const coins = solid.slice(0, count).map(([x, z]) => ({ x, z, taken: false }));

  return { n, grid, start, goal, coins, repaired };
}
