// The landing scene: one particle field that morphs, by scroll, through five layouts:
// the curve y² = x³ + 7, its break, a lattice + hash hypertree, two verifier cores, and the lane.
// Raw WebGL (no libraries); a 2D canvas draws still frames when WebGL is missing.

// ---------- small math ----------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function perspective(fov, asp, n, f, shift) {
  const t = 1 / Math.tan(fov / 2), nf = 1 / (n - f);
  return [t / asp, 0, 0, 0, 0, t, 0, 0, -shift, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0];
}
function lookAt(e, c) {
  const z = norm(sub(e, c)), x = norm(cross([0, 1, 0], z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
}
const rot = (ay, ax) => { const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax); return [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]; };
const mat3v = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
const mat4v = (m, v) => [0, 1, 2, 3].map((i) => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2] + m[12 + i]);

// ---------- geometry ----------
export const CORE = { ml: [-1.55, 0, 0], slh: [1.75, 0, 0] };
export const LAT = { ml: [-1.15, 0, 0], slh: [2.05, 0.1, 0] };
export const STATIONS = [-5, -16, -27, -38, -49];
const LANE_W = 1.7, LANE_H = 1.05, LANE_Z0 = 9, LANE_Z1 = -72;

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function build(N) {
  const R = rng(714), g = () => (R() + R() + R() - 1.5) / 1.5;
  const A = { C: new Float32Array(N * 3), B: new Float32Array(N * 3), L: new Float32Array(N * 3), K: new Float32Array(N * 3), N: new Float32Array(N * 3), R: new Float32Array(N * 4), Br: new Float32Array(N * 4), G: new Float32Array(N) };
  const set = (arr, i, v) => { arr[i * 3] = v[0]; arr[i * 3 + 1] = v[1]; arr[i * 3 + 2] = v[2]; };

  // curve polyline by arc length: x = cbrt(y² - 7), centred and scaled
  const S = 0.56, XC = 0.4, M = 600, poly = [], acc = [0];
  for (let i = 0; i <= M; i++) { const y = -5.2 + (10.4 * i) / M; poly.push([(Math.cbrt(y * y - 7) - XC) * S, y * S]); if (i) acc.push(acc[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1])); }
  const L = acc[M];
  const at = (t) => { const s = t * L; let lo = 0, hi = M; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (acc[m] < s) lo = m; else hi = m; } const f = (s - acc[lo]) / (acc[hi] - acc[lo] || 1); const p = poly[lo], q = poly[hi]; const tx = q[0] - p[0], ty = q[1] - p[1], tl = Math.hypot(tx, ty) || 1; return { p: [lerp(p[0], q[0], f), lerp(p[1], q[1], f), 0], n: [-ty / tl, tx / tl, 0] }; };
  // chord through P and Q meets the curve again at R (the group law, drawn once)
  const f = (x) => Math.sqrt(x ** 3 + 7), x1 = -1.7, x2 = 0.6, y1 = f(x1), y2 = f(x2), m = (y2 - y1) / (x2 - x1), x3 = m * m - x1 - x2, y3 = y1 + m * (x3 - x1);
  const cp = (x, y) => [(x - XC) * S, y * S, 0];
  const chordA = cp(x1 - 0.9, y1 - 0.9 * m), chordB = cp(x3 + 0.5, y3 + 0.5 * m), nodes = [cp(x1, y1), cp(x2, y2), cp(x3, y3), cp(x3, -y3)];

  const nChunks = 11, chunk = Array.from({ length: nChunks }, (_, j) => ({ d: norm([g() * 1.4, g() * 1.4, g()]), a: 0.35 + R() * 1.1, r: (R() - 0.5) * 1.3, c: at((j + 0.5) / nChunks).p }));

  // lattice: skewed basis (a module lattice, drawn in 3D)
  const n = 5, b1 = [0.64, 0, 0.05], b2 = [0.22, 0.62, 0], b3 = [0.14, 0.17, 0.66];
  const node = (i, j, k) => { const o = (n - 1) / 2; return [0, 1, 2].map((c) => (i - o) * b1[c] + (j - o) * b2[c] + (k - o) * b3[c] + LAT.ml[c]); };
  // hypertree: a binary tree whose leaves root smaller trees (SLH-DSA's structure)
  const tnodes = [], tedges = [];
  const top = (lv, ix) => [LAT.slh[0] + ((ix + 0.5) / 2 ** lv - 0.5) * 2.3, LAT.slh[1] + 1.55 - lv * 0.55, 0];
  for (let lv = 0; lv <= 3; lv++) for (let ix = 0; ix < 2 ** lv; ix++) { tnodes.push(top(lv, ix)); if (lv) tedges.push([top(lv - 1, ix >> 1), top(lv, ix)]); }
  for (let leaf = 0; leaf < 8; leaf++) { const r = top(3, leaf); const sn = (lv, ix) => [r[0] + (lv ? ((ix + 0.5) / 2 ** lv - 0.5) * 0.18 : 0), r[1] - lv * 0.5, lv ? ((ix + 0.5) / 2 ** lv - 0.5) * 1.2 : 0]; for (let lv = 1; lv <= 2; lv++) for (let ix = 0; ix < 2 ** lv; ix++) { tnodes.push(sn(lv, ix)); tedges.push([sn(lv - 1, ix >> 1), sn(lv, ix)]); } }

  const cnt = {};
  for (let i = 0; i < N; i++) {
    const r1 = R(), r2 = R(), r3 = R(), r4 = R();
    A.R.set([r1, r2, r3, r4], i * 4);
    const grp = i % 3 === 2 ? 1 : 0; // a third of the particles belong to SLH-DSA
    A.G[i] = grp;
    // ---- curve ----
    let c, bC, role = R();
    let t = R(), cpt = at(t);
    if (role < 0.84) {
      const tw = t * Math.PI * 3, off = [cpt.n[0] * Math.cos(tw), cpt.n[1] * Math.cos(tw), Math.sin(tw)];
      let v, br;
      if (role < 0.36) { v = (R() * 2 - 1) * 0.2; br = 0.42; }
      else if (role < 0.58) { v = (R() < 0.5 ? -1 : 1) * 0.2; br = 0.95; }
      else if (role < 0.72) { v = g() * 0.015; br = 1.25; }
      else { v = g() * 0.6; br = 0.16; }
      c = [cpt.p[0] + off[0] * v, cpt.p[1] + off[1] * v, off[2] * v]; bC = br;
    } else if (role < 0.93) { // axes with ticks
      const ax = R() < 0.55, s = (R() * 2 - 1) * (ax ? 2.3 : 3.2), tick = R() < 0.18;
      const q = tick ? Math.round(s / 0.56) * 0.56 : s, k = tick ? g() * 0.07 : g() * 0.004;
      c = ax ? [q, k, g() * 0.004] : [k - XC * S, q, g() * 0.004]; bC = 0.2;
    } else if (role < 0.975) { const u = R(); c = lerp3(chordA, chordB, u).map((x) => x + g() * 0.006); bC = 0.32; }
    else { const nd = nodes[(R() * 4) | 0]; c = nd.map((x) => x + g() * 0.035); bC = 1.6; }
    set(A.C, i, c);
    // ---- break: chunks along the curve shear apart and turn; debris flies further ----
    const ch = chunk[Math.min(nChunks - 1, (t * nChunks) | 0)];
    const rel = sub(c, ch.c), cr = Math.cos(ch.r), sr = Math.sin(ch.r);
    let b = [ch.c[0] + rel[0] * cr - rel[1] * sr + ch.d[0] * ch.a, ch.c[1] + rel[0] * sr + rel[1] * cr + ch.d[1] * ch.a, rel[2] + ch.d[2] * ch.a * 1.5];
    if (role >= 0.84 || R() < 0.14) { const d = norm([g(), g(), g()]), s = 0.6 + R() * 2.4; b = b.map((x, k) => x + d[k] * s); }
    set(A.B, i, b);
    // ---- lattice (ML) / hypertree (SLH) ----
    let l, bL;
    if (!grp) {
      if (R() < 0.2) { l = node((R() * n) | 0, (R() * n) | 0, (R() * n) | 0).map((x) => x + g() * 0.02); bL = 1.5; }
      else { const ii = (R() * n) | 0, jj = (R() * n) | 0, kk = (R() * n) | 0, axis = (R() * 3) | 0, s = [ii, jj, kk]; if (s[axis] === n - 1) s[axis]--; const e = [...s]; e[axis]++; l = lerp3(node(...s), node(...e), R()); bL = 0.5; }
    } else if (R() < 0.18) { l = tnodes[(R() * tnodes.length) | 0].map((x) => x + g() * 0.025); bL = 1.6; }
    else { const e = tedges[(R() * tedges.length) | 0]; l = lerp3(e[0], e[1], R()).map((x) => x + g() * 0.004); bL = 0.55; }
    set(A.L, i, l);
    // ---- cores: dense nucleus, a wire shell, an orbit ring ----
    const cc = grp ? CORE.slh : CORE.ml, rr = R();
    let k, bK;
    if (rr < 0.58) { const d = norm([g(), g(), g()]), s = 0.62 * Math.pow(R(), 1.7); k = d.map((x, j) => cc[j] + x * s); bK = 0.7; }
    else if (rr < 0.84) { const a = R() * Math.PI * 2, ring = (R() * 3) | 0, rad = 0.98; const p = ring === 0 ? [Math.cos(a), Math.sin(a), 0] : ring === 1 ? [Math.cos(a), 0, Math.sin(a)] : [0, Math.cos(a), Math.sin(a)]; k = p.map((x, j) => cc[j] + x * rad + g() * 0.006); bK = 0.55; }
    else { const a = R() * Math.PI * 2, rad = 1.42 + g() * 0.01, tl = 0.38; k = [cc[0] + Math.cos(a) * rad, cc[1] + Math.sin(a) * rad * Math.sin(tl), cc[2] + Math.sin(a) * rad * Math.cos(tl)]; bK = 0.65; }
    set(A.K, i, k);
    // ---- the lane: a corridor of frames, floor rails, and five stations ----
    // positions within each part come from a golden-ratio sequence, so lines read as even, precise dots
    const lr = R(), seq = (k) => ((cnt[k] = (cnt[k] || 0) + 1) * 0.6180339887) % 1;
    let p, bN;
    const frame = (z, s, u0) => { const Wd = LANE_W * s, H = LANE_H * s, u = u0 * 4 * (Wd + H); let x, y; if (u < 2 * Wd) { x = u - Wd; y = -H; } else if (u < 2 * Wd + 2 * H) { x = Wd; y = u - 2 * Wd - H; } else if (u < 4 * Wd + 2 * H) { x = Wd - (u - 2 * Wd - 2 * H); y = H; } else { x = -Wd; y = H - (u - 4 * Wd - 2 * H); } return [x, y, z]; };
    if (lr < 0.26) { const q = seq(0) * 27, z = LANE_Z0 - Math.floor(q) * 3; p = frame(z, 1, q % 1); bN = 1.0; }
    else if (lr < 0.7) { const q = seq(1) * 7, r = Math.floor(q), z = lerp(LANE_Z0, LANE_Z1, q % 1); p = r < 5 ? [(r / 2 - 1) * LANE_W, -LANE_H, z] : [(r === 5 ? -1 : 1) * LANE_W, LANE_H, z]; bN = r === 2 ? 0.3 : 0.55; }
    else if (lr < 0.9) { const q = seq(2) * 10, st = Math.floor(q / 2), z = STATIONS[st] - (Math.floor(q) % 2) * 0.35; p = frame(z, 1.16, q % 1); bN = 1.5; }
    else { p = [g() * 9, g() * 6, lerp(LANE_Z0, LANE_Z1, R())]; bN = 0.12; }
    set(A.N, i, p);
    A.Br.set([bC, bL, bK, bN], i * 4);
  }
  return A;
}

// ---------- camera, by stage ----------
// u runs 0..6 across the seven sections; layout i is reached over [i-0.55, i-0.1].
export const W = (i, u) => sm(i - 0.55, i - 0.1, u);
const laneZ = (u) => (u < 4 ? 9 + (4 - u) * 10 : u < 5 ? 9 - 58 * (u - 4) : -49 - 9 * Math.min(1, u - 5));
export function camera(u, asp, mouse, t) {
  const wide = asp > 1.05, d = wide ? 1 : clamp(1.05 / asp, 1, 2.1);
  const lz = laneZ(u);
  const K = [
    { e: [0, 0, 8.2 * d], c: [0, 0, 0], s: 0.27 },
    { e: [0.8, 0.5, 10 * d], c: [0, 0.1, 0], s: 0.36 },
    { e: [-0.2, 1.4, 10.2 * d], c: [0.45, 0, 0], s: 0.4 },
    { e: [0, 1.0, 10.8 * d], c: [0.1, 0, 0], s: 0.33 },
    { e: [0.15, 0.25, lz], c: [0, -0.05, lz - 14], s: 0.2 },
    { e: [0.15, 0.2, lz], c: [0, -0.05, lz - 14], s: 0.32 },
    { e: [7, 24, -14], c: [0, 0, -36], s: 0.1 },
  ];
  let e = K[0].e, c = K[0].c, s = K[0].s;
  for (let i = 1; i < 7; i++) { const w = W(i, u); e = lerp3(e, K[i].e, w); c = lerp3(c, K[i].c, w); s = lerp(s, K[i].s, w); }
  if (u > 4 && u < 6) { e = [K[4].e[0], K[4].e[1], lz]; c = [0, -0.05, lz - 14]; const w = W(6, u); e = lerp3(e, K[6].e, w); c = lerp3(c, K[6].c, w); }
  if (mouse) { e = [e[0] + mouse[0] * 0.35, e[1] + mouse[1] * 0.22, e[2]]; }
  if (t !== undefined && u < 3.6) { e = [e[0] + Math.sin(t * 0.13) * 0.12, e[1] + Math.sin(t * 0.09) * 0.08, e[2]]; }
  return { V: lookAt(e, c), P: perspective((40 * Math.PI) / 180, asp, 0.1, 140, wide ? s : 0), e };
}
// the three rotations: the curve turns, the lattice and tree turn on their centres, the cores spin
const rotations = (t, u) => ({ rc: rot(-0.5 + Math.sin(t * 0.11) * 0.55 + u * 0.6, 0.12), rl: rot(t * 0.12 + u * 0.5 - 1.1, 0.32), rk: rot(t * 0.35, 0.2) });
// world position of a particle under layout weights, for the 2D fallback
function place(A, i, u, r) {
  const p = (arr) => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]];
  const around = (v, cen, m) => { const q = mat3v(m, sub(v, cen)); return [q[0] + cen[0], q[1] + cen[1], q[2] + cen[2]]; };
  const g = A.G[i];
  let v = mat3v(r.rc, p(A.C));
  v = lerp3(v, mat3v(r.rc, p(A.B)), W(1, u));
  v = lerp3(v, around(p(A.L), g ? LAT.slh : LAT.ml, r.rl), W(2, u));
  v = lerp3(v, around(p(A.K), g ? CORE.slh : CORE.ml, r.rk), W(3, u));
  return lerp3(v, p(A.N), W(4, u));
}
export function project(cam, v, w, h) {
  const q = mat4v(cam.V, v), cl = mat4v(cam.P, q);
  if (q[2] > -0.3) return null;
  return { x: (cl[0] / cl[3] * 0.5 + 0.5) * w, y: (0.5 - cl[1] / cl[3] * 0.5) * h, z: -q[2] };
}

// ---------- shaders ----------
const VS = `
attribute vec3 aC,aB,aL,aK,aN; attribute vec4 aR,aBr; attribute float aG;
uniform mat4 uV,uP; uniform mat3 uRc,uRl,uRk; uniform vec4 uW; uniform vec3 uLa,uLb,uKa,uKb,uM;
uniform float uT,uPx,uMo,uAsp,uDim;
varying vec3 vC; varying float vA;
float st(float k){ return smoothstep(0.,1.,clamp(k*1.5-aR.w*0.5,0.,1.)); }
void main(){
  float k1=st(uW.x),k2=st(uW.y),k3=st(uW.z),k4=st(uW.w);
  vec3 la=mix(uLa,uLb,aG), ka=mix(uKa,uKb,aG), j=aR.xyz-.5;
  vec3 c=uRc*aC;
  vec3 b=uRc*aB+j*sin(uT*.35+aR.w*6.28)*.07*uMo;
  vec3 p=mix(c,b,k1);
  p=mix(p,la+uRl*(aL-la),k2);
  p=mix(p,ka+uRk*(aK-ka),k3);
  p=mix(p,aN,k4);
  p+=j*.012*sin(uT*1.1+aR.w*40.)*uMo;
  float br=mix(mix(mix(aBr.x,aBr.x*1.15,k1),aBr.y,k2),aBr.z,k3); br=mix(br,aBr.w,k4);
  vec3 bone=vec3(.93,.92,.89), steel=vec3(.45,.49,.56);
  vec3 cc=mix(steel,mix(vec3(.80,.86,1.),bone,.6),smoothstep(.15,.9,aBr.x));
  vec3 cb=mix(vec3(1.,.36,.12),vec3(1.,.72,.55),step(.8,aR.y));
  vec3 cl=mix(vec3(.56,.70,1.),vec3(.78,.65,1.),aG);
  vec3 cn=mix(steel,bone,smoothstep(.6,1.1,aBr.w));
  vC=mix(mix(mix(cc,cb,k1),cl,k2),cn,k4);
  vec4 v=uV*vec4(p,1.); float z=-v.z;
  vec4 q=uP*v;
  vec2 n=q.xy/q.w, d=(n-uM.xy)*vec2(uAsp,1.); float f=exp(-dot(d,d)*30.)*uM.z;
  n+=normalize(d+1e-5)*f*.045; q.xy=n*q.w;
  gl_Position=q;
  gl_PointSize=clamp(uPx*(.7+aR.z*.6)*(1.+f*.8)*(.8+br*.25)/max(z,.1),1.,40.);
  vA=br*(1.+f*1.6)*smoothstep(.25,1.6,z)*(1.-smoothstep(26.,62.,z))*uDim*.5;
}`;
const VSP = `
attribute vec3 aP; attribute vec4 aQ; uniform mat4 uV,uP; uniform float uPx,uDim;
varying vec3 vC; varying float vA;
void main(){ vec4 v=uV*vec4(aP,1.); float z=-v.z; gl_Position=uP*v; gl_PointSize=clamp(uPx*aQ.w/max(z,.1),1.,90.);
  vC=aQ.rgb; vA=smoothstep(.4,2.,z)*(1.-smoothstep(30.,66.,z))*uDim; }`;
const FS = `
precision mediump float; varying vec3 vC; varying float vA; uniform vec4 uS; uniform vec2 uRes;
void main(){ vec2 d=gl_PointCoord*2.-1.; float r=dot(d,d); if(r>1.) discard;
  float a=exp(-r*5.)*.85+(1.-r)*.15;
  float x=gl_FragCoord.x/uRes.x, s=mix(1.,mix(uS.w,1.,smoothstep(uS.x,uS.y,x)),uS.z);
  gl_FragColor=vec4(vC*a*vA*s,1.); }`;

// ---------- the scene ----------
export function createScene(canvas, opts) {
  const { count, reduced, onFrame } = opts;
  const state = { u: 0, mouse: [0, 0], mouseOn: 0, mouseTarget: 0, mx: [0, 0], ops: [], hidden: false, t0: performance.now() };
  const A = build(count);
  const gl = !opts.force2d && canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, premultipliedAlpha: false, powerPreference: "high-performance" });
  let w = 0, h = 0, dpr = 1, raf = 0;
  const resize = () => {
    dpr = Math.min(2, devicePixelRatio || 1) * (count < 8000 ? 0.85 : 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  };
  resize();
  const look = () => {
    const wide = w / h > 1.05, u = state.u;
    // the scrim dims the left of the scene where copy sits; on phones the whole scene dims instead
    const scrim = wide ? [0.14, 0.56, lerp(0.86, 0.95, W(1, u)) * (1 - W(5, u)), 0.13] : [0, 1, 0, 1];
    const dim = (wide ? 1 : 0.5) * (1 - 0.5 * W(5, u)) * (1 - 0.2 * W(6, u));
    return { scrim, dim };
  };

  if (!gl) return fallback2d(canvas, A, state, opts, () => { resize(); return { w, h, dpr }; }, look);

  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const program = (vs) => { const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const loc = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; loc[name] = gl.getUniformLocation(p, name); } return { p, loc }; };
  const main = program(VS), pk = program(VSP);
  const attrs = [["aC", A.C, 3], ["aB", A.B, 3], ["aL", A.L, 3], ["aK", A.K, 3], ["aN", A.N, 3], ["aR", A.R, 4], ["aBr", A.Br, 4], ["aG", A.G, 1]].map(([name, data, size]) => {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return { loc: gl.getAttribLocation(main.p, name), b, size };
  });
  const MAXP = 32 * 7, pbuf = gl.createBuffer(), pdata = new Float32Array(MAXP * 7);
  const pP = gl.getAttribLocation(pk.p, "aP"), pQ = gl.getAttribLocation(pk.p, "aQ");
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(11 / 255, 14 / 255, 19 / 255, 1);

  const COL = { "ml-dsa-44": [0.56, 0.7, 1], "slh-dsa-sha2-128s": [0.78, 0.65, 1] };
  function packets(t, u) {
    const ops = state.ops.slice(0, 32), n = ops.length;
    if (!n || W(4, u) < 0.02) return 0;
    let k = 0;
    const span = LANE_Z0 + 3 - LANE_Z1, speed = 3.2;
    ops.forEach((o, i) => {
      const ml = o.scheme !== "slh-dsa-sha2-128s", size = 0.16 * Math.sqrt((o.packed_bytes || 4448) / 4448);
      const z0 = LANE_Z0 + 3 - (((t * speed) / span + i / n + (i * 0.37) % 0.05) % 1) * span;
      const x = ml ? -0.5 : 0.5, y = -0.5 + (i % 3) * 0.1, c = COL[o.scheme] ?? [0.6, 0.6, 0.6];
      for (let j = 0; j < 7; j++) {
        const f = 1 - j / 7, z = z0 + j * size * 3;
        pdata.set([x, y, z, c[0] * f * 1.1, c[1] * f * 1.1, c[2] * f * 1.1, size * 22 * (j ? 0.55 * f : 1)], k * 7); k++;
      }
    });
    return k;
  }

  function frame(now) {
    raf = 0;
    const t = reduced ? 0 : (now - state.t0) / 1000, u = state.u;
    state.mouseOn += (state.mouseTarget - state.mouseOn) * 0.08;
    state.mx = [lerp(state.mx[0], state.mouse[0], 0.06), lerp(state.mx[1], state.mouse[1], 0.06)];
    const asp = w / h, cam = camera(u, asp, reduced ? null : [state.mx[0] * state.mouseOn, state.mx[1] * state.mouseOn], reduced ? undefined : t), r = rotations(t, reduced ? Math.round(u) : u);
    const { scrim, dim } = look();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(main.p);
    const L = main.loc, px = dpr * Math.min(h, 1100) / 900 * 30;
    gl.uniformMatrix4fv(L.uV, false, cam.V); gl.uniformMatrix4fv(L.uP, false, cam.P);
    gl.uniformMatrix3fv(L.uRc, false, r.rc); gl.uniformMatrix3fv(L.uRl, false, r.rl); gl.uniformMatrix3fv(L.uRk, false, r.rk);
    gl.uniform4f(L.uW, W(1, u), W(2, u), W(3, u), W(4, u));
    gl.uniform3fv(L.uLa, LAT.ml); gl.uniform3fv(L.uLb, LAT.slh); gl.uniform3fv(L.uKa, CORE.ml); gl.uniform3fv(L.uKb, CORE.slh);
    gl.uniform3f(L.uM, state.mouse[0], state.mouse[1], reduced ? 0 : state.mouseOn);
    gl.uniform1f(L.uT, t); gl.uniform1f(L.uPx, px); gl.uniform1f(L.uMo, reduced ? 0 : 1); gl.uniform1f(L.uAsp, asp); gl.uniform1f(L.uDim, dim * (count < 8000 ? 1.35 : 1));
    gl.uniform4fv(L.uS, scrim); gl.uniform2f(L.uRes, canvas.width, canvas.height);
    for (const a of attrs) { gl.bindBuffer(gl.ARRAY_BUFFER, a.b); gl.enableVertexAttribArray(a.loc); gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, 0, 0); }
    gl.drawArrays(gl.POINTS, 0, count);
    for (const a of attrs) gl.disableVertexAttribArray(a.loc);
    const np = packets(t, u);
    if (np) {
      gl.useProgram(pk.p);
      const Q = pk.loc;
      gl.uniformMatrix4fv(Q.uV, false, cam.V); gl.uniformMatrix4fv(Q.uP, false, cam.P);
      gl.uniform1f(Q.uPx, px); gl.uniform1f(Q.uDim, W(4, u) * Math.max(dim, 0.6));
      gl.uniform4fv(Q.uS, scrim); gl.uniform2f(Q.uRes, canvas.width, canvas.height);
      gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.bufferData(gl.ARRAY_BUFFER, pdata.subarray(0, np * 7), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(pP); gl.vertexAttribPointer(pP, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(pQ); gl.vertexAttribPointer(pQ, 4, gl.FLOAT, false, 28, 12);
      gl.drawArrays(gl.POINTS, 0, np);
      gl.disableVertexAttribArray(pP); gl.disableVertexAttribArray(pQ);
    }
    onFrame?.({ cam, u, t, w, h, rot: r });
    if (!reduced && !state.hidden) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && !state.hidden) raf = requestAnimationFrame(frame); };
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(raf); state.hidden = true; });
  document.addEventListener("visibilitychange", () => { state.hidden = document.hidden; if (!state.hidden) kick(); else { cancelAnimationFrame(raf); raf = 0; } });
  addEventListener("resize", () => { resize(); kick(); });
  kick();
  return {
    kind: "webgl",
    set(u) { if (u !== state.u) { state.u = u; if (reduced) kick(); } },
    pointer(x, y, on) { state.mouse = [x, y]; state.mouseTarget = on ? 1 : 0; },
    ops(list) { state.ops = list; kick(); },
    kick,
  };
}

// ---------- 2D still frames (no WebGL) ----------
function fallback2d(canvas, A, state, opts, size, look) {
  const ctx = canvas.getContext("2d");
  const N = A.G.length, step = Math.max(1, Math.floor(N / 5000));
  const draw = () => {
    const { w, h, dpr } = size(), u = Math.round(state.u), asp = w / h, cam = camera(u, asp), r = rotations(0, u), { scrim, dim } = look();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0b0e13"; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";
    const col = u === 1 ? "255,91,31" : u === 2 || u === 3 ? null : "235,232,225";
    for (let i = 0; i < N; i += step) {
      const q = project(cam, place(A, i, u, r), w, h);
      if (!q || q.x < 0 || q.x > w || q.y < 0 || q.y > h) continue;
      const br = A.Br[i * 4 + Math.min(3, Math.max(0, u - 1))] ?? 1;
      const s = scrim[2] ? lerp(1, lerp(scrim[3], 1, sm(scrim[0], scrim[1], q.x / w)), scrim[2]) : 1;
      const a = clamp(br * 0.55 * dim * s * (1 - sm(26, 62, q.z)));
      ctx.fillStyle = `rgba(${col ?? (A.G[i] ? "200,166,255" : "143,178,255")},${a.toFixed(3)})`;
      const d = clamp(12 / q.z, 0.8, 3);
      ctx.fillRect(q.x - d / 2, q.y - d / 2, d, d);
    }
    ctx.globalCompositeOperation = "source-over";
    opts.onFrame?.({ cam, u, t: 0, w, h, rot: r });
  };
  let last = -1, pending = 0;
  const kick = () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; draw(); }); };
  addEventListener("resize", kick);
  kick();
  return { kind: "2d", set(u) { state.u = u; const k = Math.round(u); if (k !== last) { last = k; kick(); } }, pointer() {}, ops() {}, kick };
}
