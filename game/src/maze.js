// Lumen Deep — maze generation and pathfinding.
// A depth is carved with an iterative recursive-backtracker, then braided:
// a fraction of dead ends are knocked through so the cave loops back on
// itself and a wrong turn is a detour, never a trap.

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function next() {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

const DIRS = [
  { dx: 0, dy: -1, wall: 1, opp: 4 },
  { dx: 1, dy: 0, wall: 2, opp: 8 },
  { dx: 0, dy: 1, wall: 4, opp: 1 },
  { dx: -1, dy: 0, wall: 8, opp: 2 },
];

export class Maze {
  constructor(cols, rows, rng, braid = 0.22) {
    this.cols = cols;
    this.rows = rows;
    this.walls = new Uint8Array(cols * rows).fill(15);
    this.carve(rng);
    this.braid(rng, braid);
  }

  idx(x, y) { return y * this.cols + x; }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.cols && y < this.rows; }
  open(x, y, dir) { return (this.walls[this.idx(x, y)] & DIRS[dir].wall) === 0; }

  carve(rng) {
    const seen = new Uint8Array(this.cols * this.rows);
    const stack = [[0, 0]];
    seen[0] = 1;
    while (stack.length) {
      const [x, y] = stack[stack.length - 1];
      const options = [];
      for (let d = 0; d < 4; d++) {
        const nx = x + DIRS[d].dx, ny = y + DIRS[d].dy;
        if (this.inside(nx, ny) && !seen[this.idx(nx, ny)]) options.push(d);
      }
      if (!options.length) { stack.pop(); continue; }
      const d = options[(rng() * options.length) | 0];
      const nx = x + DIRS[d].dx, ny = y + DIRS[d].dy;
      this.walls[this.idx(x, y)] &= ~DIRS[d].wall;
      this.walls[this.idx(nx, ny)] &= ~DIRS[d].opp;
      seen[this.idx(nx, ny)] = 1;
      stack.push([nx, ny]);
    }
  }

  braid(rng, fraction) {
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const w = this.walls[this.idx(x, y)];
        const openCount = 4 - [1, 2, 4, 8].filter((b) => w & b).length;
        if (openCount !== 1 || rng() > fraction) continue;
        const closed = [];
        for (let d = 0; d < 4; d++) {
          const nx = x + DIRS[d].dx, ny = y + DIRS[d].dy;
          if (this.inside(nx, ny) && (w & DIRS[d].wall)) closed.push(d);
        }
        if (!closed.length) continue;
        const d = closed[(rng() * closed.length) | 0];
        const nx = x + DIRS[d].dx, ny = y + DIRS[d].dy;
        this.walls[this.idx(x, y)] &= ~DIRS[d].wall;
        this.walls[this.idx(nx, ny)] &= ~DIRS[d].opp;
      }
    }
  }

  // Breadth-first distances from (sx, sy); -1 where unreachable.
  distances(sx, sy) {
    const dist = new Int32Array(this.cols * this.rows).fill(-1);
    const queue = [this.idx(sx, sy)];
    dist[queue[0]] = 0;
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      const x = cur % this.cols, y = (cur / this.cols) | 0;
      for (let d = 0; d < 4; d++) {
        if (!this.open(x, y, d)) continue;
        const nx = x + DIRS[d].dx, ny = y + DIRS[d].dy;
        const ni = this.idx(nx, ny);
        if (dist[ni] === -1) { dist[ni] = dist[cur] + 1; queue.push(ni); }
      }
    }
    return dist;
  }

  // Shortest path as a list of [x, y] cells, start excluded, goal included.
  path(sx, sy, gx, gy) {
    if (sx === gx && sy === gy) return [];
    const prev = new Int32Array(this.cols * this.rows).fill(-2);
    const start = this.idx(sx, sy), goal = this.idx(gx, gy);
    prev[start] = -1;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      if (cur === goal) break;
      const x = cur % this.cols, y = (cur / this.cols) | 0;
      for (let d = 0; d < 4; d++) {
        if (!this.open(x, y, d)) continue;
        const ni = this.idx(x + DIRS[d].dx, y + DIRS[d].dy);
        if (prev[ni] === -2) { prev[ni] = cur; queue.push(ni); }
      }
    }
    if (prev[goal] === -2) return null;
    const cells = [];
    for (let cur = goal; cur !== start; cur = prev[cur]) {
      cells.push([cur % this.cols, (cur / this.cols) | 0]);
    }
    return cells.reverse();
  }

  farthest(dist) {
    let best = 0;
    for (let i = 1; i < dist.length; i++) if (dist[i] > dist[best]) best = i;
    return [best % this.cols, (best / this.cols) | 0, dist[best]];
  }
}

export { DIRS };
