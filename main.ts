// Rubik's Cube solver, 6 December 2026 — variant A: two-phase search.
//
// A from-scratch two-phase solver (Kociemba's method, re-derived here):
// phase 1 drives the cube into the subgroup G1 (all corners and edges
// oriented, UD-slice edges in the slice) with an IDA* search guided by
// three pruning tables; phase 2 solves inside G1 with a second IDA*
// guided by permutation pruning tables.
//
// The competition caps an entry's repository at 1 MiB, so no lookup table
// ships with the code: every table is built at run time, once, at startup
// (move tables by applying each move to a representative state, pruning
// tables by breadth-first search over coordinate pairs). That costs about
// three seconds of the 60 s wall budget and leaves the rest for search.
//
// Input: /input/<id>/cube.txt (MAKEFUN_INPUT_DIR when set). Output:
// /output/<id>/solution.txt (MAKEFUN_OUTPUT_DIR when set), one move
// string per cube, at most 1,024 bytes each.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const START = Date.now();
const DEADLINE = START + 55000; // 60 s wall; keep 5 s of margin for IO

const FACES = 'URFDLB';
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const G1_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function applyBasic(st, mv) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = mv.cp[to]; cp[to] = st.cp[from]; co[to] = (st.co[from] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = mv.ep[to]; ep[to] = st.ep[from]; eo[to] = (st.eo[from] + mv.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
function applyMove(st, m) {
  const face = BASIC[(m / 3) | 0];
  let s = st;
  for (let k = 0; k <= m % 3; k++) s = applyBasic(s, face);
  return s;
}
function fromFacelets(s) {
  const c = solvedState();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0) return null;
    c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0) return null;
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---- coordinates ---------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = Array.from({ length: 13 }, () => new Array(5).fill(0));
for (let n = 0; n <= 12; n++) { BINOM[n][0] = 1; for (let k = 1; k <= 4; k++) BINOM[n][k] = (n < k) ? 0 : (BINOM[n - 1][k - 1] + BINOM[n - 1][k]); }
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * (3 ** i); return t; }
function flipOf(eo) { let t = 0; for (let i = 0; i < 11; i++) t += eo[i] * (2 ** i); return t; }
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (BINOM[pos[0]][1] + BINOM[pos[1]][2] + BINOM[pos[2]][3] + BINOM[pos[3]][4]);
}
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; idx += c * FACT[n - 1 - i]; }
  return idx;
}
const cpOf = (cp) => permIndex(cp, 8);
const epUDOf = (ep) => permIndex(ep.slice(0, 8), 8);
const mpOf = (ep) => permIndex(ep.slice(8, 12).map((v) => v - 8), 4);
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- tables, built at run time -------------------------------------------
// Inverse coordinates: a coordinate value back to the cubie arrays it
// stands for, so a move table can be built by applying each move to the
// representative state of every coordinate value.
function coOf(t) { const co = new Array(8).fill(0); let s = 0; for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - (s % 3)) % 3; return co; }
function eoOf(t) { const eo = new Array(12).fill(0); let s = 0; for (let i = 0; i < 11; i++) { eo[i] = t % 2; s += eo[i]; t = (t / 2) | 0; } eo[11] = s % 2; return eo; }
function epOfSlice(s) {
  // Unrank the 4 slice-edge positions from the reversed rank 494 - s.
  const pos = [];
  let r = 494 - s;
  for (let k = 4; k >= 1; k--) { let p = k - 1; while (BINOM[p + 1][k] <= r) p++; pos.push(p); r -= BINOM[p][k]; }
  pos.sort((a, b) => a - b);
  const ep = new Array(12); let ud = 0;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? 8 + pos.indexOf(i) : ud++;
  return ep;
}
function permFrom(idx, n) {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; p[i] = avail.splice((idx / f) | 0, 1)[0]; idx %= f; }
  return p;
}
const cpFrom = (i) => permFrom(i, 8);
const epFromUD = (i) => [...permFrom(i, 8), 8, 9, 10, 11];
const epFromMP = (i) => [0, 1, 2, 3, 4, 5, 6, 7, ...permFrom(i, 4).map((v) => v + 8)];

function buildMoveTables() {
  const twistMove = new Uint16Array(2187 * 18);
  const flipMove = new Uint16Array(2048 * 18);
  const sliceMove = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const base = { ...solvedState(), co: coOf(t) };
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMove(base, m).co);
  }
  for (let t = 0; t < 2048; t++) {
    const base = { ...solvedState(), eo: eoOf(t) };
    for (let m = 0; m < 18; m++) flipMove[t * 18 + m] = flipOf(applyMove(base, m).eo);
  }
  for (let t = 0; t < 495; t++) {
    const base = { ...solvedState(), ep: epOfSlice(t) };
    for (let m = 0; m < 18; m++) sliceMove[t * 18 + m] = sliceOf(applyMove(base, m).ep);
  }
  const cpMove = new Uint16Array(40320 * 10);
  const epMove = new Uint16Array(40320 * 10);
  const mpMove = new Uint16Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const base = { ...solvedState(), cp: cpFrom(c) };
    for (let k = 0; k < 10; k++) cpMove[c * 10 + k] = cpOf(applyMove(base, G1_MOVES[k]).cp);
  }
  for (let e = 0; e < 40320; e++) {
    const base = { ...solvedState(), ep: epFromUD(e) };
    for (let k = 0; k < 10; k++) epMove[e * 10 + k] = epUDOf(applyMove(base, G1_MOVES[k]).ep);
  }
  for (let q = 0; q < 24; q++) {
    const base = { ...solvedState(), ep: epFromMP(q) };
    for (let k = 0; k < 10; k++) mpMove[q * 10 + k] = mpOf(applyMove(base, G1_MOVES[k]).ep);
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove, mpMove };
}

// Breadth-first search over a coordinate space: dist[s] is the fewest
// moves from the solved coordinate 0. `step(cur, m)` gives the next
// coordinate after move m; `moves` lists the move indices to expand.
function bfs(size, moves, step) {
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++];
    const d = dist[cur];
    for (const m of moves) {
      const nxt = step(cur, m);
      if (dist[nxt] === 255) { dist[nxt] = d + 1; q[tail++] = nxt; }
    }
  }
  return dist;
}

function buildPrune(T) {
  const all18 = Array.from({ length: 18 }, (_, i) => i);
  const g1idx = Array.from({ length: 10 }, (_, i) => i);
  const T1 = bfs(2187 * 495, all18, (cur, m) => {
    const tw = (cur / 495) | 0, sl = cur % 495;
    return T.twistMove[tw * 18 + m] * 495 + T.sliceMove[sl * 18 + m];
  });
  const T2 = bfs(2048 * 495, all18, (cur, m) => {
    const fl = (cur / 495) | 0, sl = cur % 495;
    return T.flipMove[fl * 18 + m] * 495 + T.sliceMove[sl * 18 + m];
  });
  const T3 = bfs(2187 * 2048, all18, (cur, m) => {
    const tw = (cur / 2048) | 0, fl = cur % 2048;
    return T.twistMove[tw * 18 + m] * 2048 + T.flipMove[fl * 18 + m];
  });
  const P1 = bfs(40320 * 24, g1idx, (cur, k) => {
    const cp = (cur / 24) | 0, mp = cur % 24;
    return T.cpMove[cp * 10 + k] * 24 + T.mpMove[mp * 10 + k];
  });
  const P2 = bfs(40320 * 24, g1idx, (cur, k) => {
    const ep = (cur / 24) | 0, mp = cur % 24;
    return T.epMove[ep * 10 + k] * 24 + T.mpMove[mp * 10 + k];
  });
  const CPD = bfs(40320, g1idx, (cur, k) => T.cpMove[cur * 10 + k]);
  const EPD = bfs(40320, g1idx, (cur, k) => T.epMove[cur * 10 + k]);
  const MPD = bfs(24, g1idx, (cur, k) => T.mpMove[cur * 10 + k]);
  return { T1, T2, T3, P1, P2, CPD, EPD, MPD };
}

const TABLES_T0 = Date.now();
const _MT = buildMoveTables();
const _PT = buildPrune(_MT);
const twistMove = _MT.twistMove;
const flipMove = _MT.flipMove;
const sliceMove = _MT.sliceMove;
const cpMove = _MT.cpMove;
const epMove = _MT.epMove;
const mpMove = _MT.mpMove;
const T1 = _PT.T1;
const T2 = _PT.T2;
const T3 = _PT.T3;
const P1 = _PT.P1;
const P2 = _PT.P2;
const CPD = _PT.CPD;
const EPD = _PT.EPD;
const MPD = _PT.MPD;
console.log(`tables built in ${Date.now() - TABLES_T0}ms`);
// Sanity: the solved coordinate must be distance 0 in every table; if a
// BFS mis-indexed a table this fails loudly instead of misguiding search.
if (T1[0] !== 0 || T2[0] !== 0 || T3[0] !== 0 || P1[0] !== 0 || P2[0] !== 0 || CPD[0] !== 0 || EPD[0] !== 0 || MPD[0] !== 0) {
  throw new Error('pruning tables failed to build (solved state is not distance 0)');
}

function h1(tw, fl, sl) {
  const a = T1[tw * 495 + sl], b = T2[fl * 495 + sl], c = T3[tw * 2048 + fl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function h2(cp, ep, mp) {
  const a = P1[cp * 24 + mp], b = P2[ep * 24 + mp], c = CPD[cp], d = EPD[ep], e = MPD[mp];
  let m = a > b ? a : b;
  if (c > m) m = c;
  if (d > m) m = d;
  if (e > m) m = e;
  return m;
}

// ---- phase 1: DFS at exactly `depth`, collecting up to `cap` solutions ----
function phase1(tw, fl, sl, depth, cap, deadline) {
  const found = [];
  const path = new Array(depth);
  let nodes = 0;
  dfs1(tw, fl, sl, 0, depth, -1, path, found, cap, deadline);
  return { depth, sols: found, nodes };
  function dfs1(t, f, s, g, bound, prevFace, pth, out, capN, dl) {
    if (out.length >= capN) return true;
    if ((++nodes & 4095) === 0 && Date.now() > dl) return true;
    const h = h1(t, f, s);
    if (g + h > bound) return false;
    if (g === bound) {
      if (t === 0 && f === 0 && s === 0) { out.push(pth.slice(0, g)); return out.length >= capN; }
      return false;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      pth[g] = m;
      if (dfs1(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m], g + 1, bound, face, pth, out, capN, dl)) return true;
    }
    return false;
  }
}

// ---- phase 2: IDA* inside G1, first solution at increasing depth ----------
function phase2(cp, ep, mp, maxDepth, deadline) {
  const path = new Array(maxDepth);
  let nodes = 0;
  for (let depth = h2(cp, ep, mp); depth <= maxDepth; depth++) {
    nodes = 0;
    if (dfs2(cp, ep, mp, 0, depth, -1, path, deadline)) return { depth, sol: path.slice(0, depth), nodes };
    if (Date.now() > deadline) return { depth: -1, sol: null, nodes };
  }
  return { depth: -1, sol: null, nodes };
  function dfs2(c, e, q, g, bound, prevFace, pth, dl) {
    if ((++nodes & 4095) === 0 && Date.now() > dl) return false;
    const h = h2(c, e, q);
    if (g + h > bound) return false;
    if (g === bound) return c === 0 && e === 0 && q === 0;
    for (let k = 0; k < 10; k++) {
      if (G1_FACE[k] === prevFace) continue;
      pth[g] = G1_MOVES[k];
      if (dfs2(cpMove[c * 10 + k], epMove[e * 10 + k], mpMove[q * 10 + k], g + 1, bound, G1_FACE[k], pth, dl)) return true;
    }
    return false;
  }
}

// ---- solve one cube -------------------------------------------------------
function solveCube(facelets, cubeDeadline) {
  const st = fromFacelets(facelets);
  if (!st) return { moves: [], ok: false, detail: 'bad facelets' };
  const tw = twistOf(st.co), fl = flipOf(st.eo), sl = sliceOf(st.ep);
  if (tw === 0 && fl === 0 && sl === 0 && cpOf(st.cp) === 0 && epUDOf(st.ep) === 0 && mpOf(st.ep) === 0) {
    return { moves: [], ok: true, detail: 'already solved' };
  }
  let best = null; // {moves:number[], total:number}
  const h1min = h1(tw, fl, sl);
  // Try phase-1 depths from the minimum upward; a deeper phase 1 can still
  // win when it buys a much shorter phase 2. The search is fast when the
  // heuristic prunes, so use the cube's time budget, not a shallow cap.
  for (let d1 = h1min; d1 <= 13; d1++) {
    if (Date.now() > cubeDeadline) break;
    if (best && d1 >= best.total) break; // a longer phase 1 cannot beat it
    const r1 = phase1(tw, fl, sl, d1, 5000, cubeDeadline);
    if (r1.sols.length === 0) continue; // no phase-1 solution at this depth
    for (const p1 of r1.sols) {
      if (Date.now() > cubeDeadline) break;
      // Apply the phase-1 moves to the cubie state to get phase-2 coords.
      let s2 = st;
      for (const m of p1) s2 = applyMove(s2, m);
      const cp = cpOf(s2.cp), ep = epUDOf(s2.ep), mp = mpOf(s2.ep);
      const maxD2 = best ? best.total - d1 - 1 : 20;
      if (maxD2 < h2(cp, ep, mp)) continue;
      const r2 = phase2(cp, ep, mp, maxD2, cubeDeadline);
      if (r2.sol) {
        const total = d1 + r2.depth;
        if (!best || total < best.total) {
          best = { moves: [...p1, ...r2.sol], total };
          if (total <= 15) return { moves: best.moves, ok: true, detail: `${total} moves` };
        }
      }
    }
  }
  if (!best) return { moves: [], ok: false, detail: 'no solution in budget' };
  return { moves: best.moves, ok: true, detail: `${best.total} moves` };
}

// ---- main -----------------------------------------------------------------
const ids = readdirSync(IN).sort();
let cubesLeft = ids.length;
for (const id of ids) {
  const facelets = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  const share = Math.max(2500, Math.floor((DEADLINE - Date.now()) / cubesLeft));
  const cubeDeadline = Math.min(DEADLINE, Date.now() + share);
  const t0 = Date.now();
  const r = solveCube(facelets, cubeDeadline);
  const ms = Date.now() - t0;
  mkdirSync(join(OUT, id), { recursive: true });
  const text = r.moves.map(moveName).join(' ');
  writeFileSync(join(OUT, id, 'solution.txt'), text + '\n', 'utf8');
  console.log(`${id}: ${r.ok ? 'SOLVED' : 'FAILED'} ${r.detail} in ${ms}ms`);
  cubesLeft--;
}
console.log(`done in ${Date.now() - START}ms`);
