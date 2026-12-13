// /why: the scroll story. Every animation is a function of scroll position (scrubbed, so scrolling
// up reverses it), drawn on requestAnimationFrame only when something changed. No libraries.
import { getJson, fmt, laneOrigin, fillOrigin, wireCopy, ecdsaSignature, splitField } from "/js/common.js";

fillOrigin();
wireCopy();

const $ = (id) => document.getElementById(id);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches && !reduce;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t) => t * t * (3 - 2 * t);
const C = { mint: "#3df5b0", red: "#ff5a5a", grey: "#56625f", pq2: "#8fb8ff", text: "#c9d1cf", muted: "#8b9894", bg: "#0b0f0e" };
const hexBytes = (hex) => { const h = hex.replace(/^0x/, ""); const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16); return out; };
const pseudo = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (Math.sin(i * 12.9898 + seed) * 43758.5453 % 1 + 1) % 1 * 256 | 0);

// ---------- anonymous counts (daily totals, no identifiers) ----------
const beacon = (name) => { try { navigator.sendBeacon("/api/event", name); } catch {} };
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-event]");
  if (!t) return;
  if (t.classList.contains("copyable")) { if (e.target.closest(".copy-btn")) beacon(t.dataset.event); }
  else beacon(t.dataset.event);
});

// ---------- canvas helper ----------
function fit(canvas) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// ---------- data ----------
const data = { ml: pseudo(3732, 1), slh: pseudo(7888, 2), ecdsa: pseudo(65, 3), status: null, config: null };
async function loadBytes() {
  const [ml, slh] = await Promise.all(["ml-dsa-44", "slh-dsa-sha2-128s"].map((s) => getJson(`/api/signature?scheme=${s}`).catch(() => null)));
  if (ml?.signature) data.ml = hexBytes(ml.signature);
  if (slh?.signature) data.slh = hexBytes(slh.signature);
  data.mlSig = ml?.signature ? hexBytes(splitField("ml-dsa-44", ml.signature).signature) : data.ml.subarray(1312);
  const carrier = ml ?? slh;
  if (carrier?.txHash) { const e = await ecdsaSignature(carrier.txHash).catch(() => null); if (e) data.ecdsa = hexBytes(e); }
  invalidate();
}

// ---------- 1. hero byte field ----------
const hero = { canvas: $("hero-field"), vis: $("hero-vis"), tip: $("byte-tip"), pointer: null, influence: 0, visible: true, t0: performance.now() };
function drawHero(now) {
  const { ctx, w, h } = fit(hero.canvas);
  const bytes = data.mlSig ?? data.ml;
  const cs = w < 420 ? 10 : 13, gap = 2;
  const cols = Math.floor(w / cs), rows = Math.ceil(h / cs) + 1;
  const drift = reduce ? 0 : ((now - hero.t0) / 1000) * 0.45; // rows per second
  const shift = Math.floor(drift), frac = drift - shift;
  const p = hero.pointer, R = 80;
  let hovered = null, best = Infinity;
  for (let r = 0; r < rows; r++) {
    const y = (r - frac) * cs;
    for (let c = 0; c < cols; c++) {
      const i = ((r + shift) * cols + c) % bytes.length;
      const b = bytes[i];
      const x = c * cs;
      let k = 0;
      if (p && hero.influence > 0) {
        const d = Math.hypot(x + cs / 2 - p.x, y + cs / 2 - p.y);
        if (d < R) k = (1 - d / R) * hero.influence;
        if (d < best && d < cs) { best = d; hovered = { b, x: x + cs / 2, y }; }
      }
      const a = 0.12 + 0.78 * (b / 255);
      const s = (cs - gap) * (1 + 0.15 * k);
      ctx.fillStyle = k > 0 ? `rgba(${61 + 140 * k | 0},245,${176 + 60 * k | 0},${Math.min(1, a + 0.5 * k)})` : `rgba(61,245,176,${a})`;
      ctx.fillRect(x + (cs - s) / 2, y + (cs - s) / 2, s, s);
    }
  }
  if (hovered && hero.influence > 0.5) {
    hero.tip.hidden = false;
    hero.tip.textContent = `0x${hovered.b.toString(16).padStart(2, "0")}`;
    hero.tip.style.left = `${hovered.x}px`; hero.tip.style.top = `${hovered.y}px`;
  } else hero.tip.hidden = true;
}
if (finePointer) {
  hero.canvas.addEventListener("pointermove", (e) => { const r = hero.canvas.getBoundingClientRect(); hero.pointer = { x: e.clientX - r.left, y: e.clientY - r.top }; hero.target = 1; kick(); });
  hero.canvas.addEventListener("pointerleave", () => { hero.target = 0; kick(); });
}
new IntersectionObserver(([e]) => { hero.visible = e.isIntersecting; if (hero.visible) kick(); }).observe(hero.canvas);

// ---------- scenes (2-7), each a function of its section's progress p in [0, 1] ----------
const scenes = {
  ecdsa(p) {
    const { ctx, w, h } = fit($("scene-ecdsa"));
    const cols = 13, rows = 5;
    const cs = Math.floor(Math.min(w / cols, h / rows, 44)), gap = Math.max(2, cs * 0.12);
    const ox = (w - cols * cs) / 2, oy = (h - rows * cs) / 2;
    const scan = -0.08 + 1.16 * clamp((p - 0.12) / 0.6);
    for (let i = 0; i < 65; i++) {
      const c = i % cols, r = (i / cols) | 0, x = ox + c * cs, y = oy + r * cs;
      const red = (c + 0.5) / cols < scan;
      const a = 0.25 + 0.75 * (data.ecdsa[i] / 255);
      ctx.fillStyle = red ? `rgba(255,90,90,${a})` : `rgba(201,209,207,${a * 0.6})`;
      ctx.fillRect(x + gap / 2, y + gap / 2, cs - gap, cs - gap);
    }
    if (scan > 0 && scan < 1) {
      const x = ox + scan * cols * cs;
      const g = ctx.createLinearGradient(x - 30, 0, x + 4, 0);
      g.addColorStop(0, "rgba(255,90,90,0)"); g.addColorStop(1, "rgba(255,90,90,0.45)");
      ctx.fillStyle = g; ctx.fillRect(x - 30, oy - 12, 34, rows * cs + 24);
      ctx.fillStyle = C.red; ctx.fillRect(x, oy - 12, 2, rows * cs + 24);
    }
    $("ecdsa-label").style.setProperty("--forged", scan >= 1 ? 1 : 0);
  },

  sizes(p) {
    const { ctx, w, h } = fit($("scene-sizes"));
    const blocks = [
      { label: "ECDSA", n: 65, shown: 65, bytes: data.ecdsa, color: [86, 98, 95] },
      { label: "ML-DSA-44", n: 3732, shown: Math.round(3732 * ease(clamp((p - 0.08) / 0.35))), bytes: data.ml, color: [61, 245, 176] },
      { label: "SLH-DSA-SHA2-128s", n: 7888, shown: Math.round(7888 * ease(clamp((p - 0.48) / 0.4))), bytes: data.slh, color: [143, 184, 255] },
    ];
    const labelH = 24, gapH = 10;
    let best = { cell: 0, cols: 0 };
    for (let cols = 40; cols <= 220; cols++) {
      const rows = blocks.reduce((s, b) => s + Math.ceil(b.n / cols), 0);
      const cell = Math.min(w / cols, (h - blocks.length * (labelH + gapH)) / rows);
      if (cell > best.cell) best = { cell, cols };
    }
    const cs = best.cell, cols = best.cols, pad = cs >= 4 ? 1 : cs >= 2.5 ? 0.5 : 0;
    const ox = (w - cols * cs) / 2;
    let y = 0;
    ctx.font = `500 13px "Plex Mono", ui-monospace, monospace`; ctx.textBaseline = "top";
    for (const b of blocks) {
      ctx.fillStyle = C.text; ctx.fillText(`${b.label}  ${fmt(b.shown)} bytes`, ox, y + 4);
      y += labelH;
      const [r, g, bl] = b.color;
      for (let i = 0; i < b.shown; i++) {
        const a = 0.2 + 0.8 * (b.bytes[i % b.bytes.length] / 255);
        ctx.fillStyle = `rgba(${r},${g},${bl},${a})`;
        ctx.fillRect(ox + (i % cols) * cs, y + ((i / cols) | 0) * cs, cs - pad, cs - pad);
      }
      y += Math.ceil(b.n / cols) * cs + gapH;
    }
  },

  chips(p) { for (const c of $("scene-chips").children) c.classList.toggle("on", p >= Number(c.dataset.at)); },

  gap(p) {
    const env = Math.sin(Math.PI * clamp((p - 0.15) / 0.5));
    [...$("scene-gap").children].forEach((b, i) => { b.style.transform = `translateX(${Math.sin(p * 70 + i * 1.7) * 5 * env}px)`; });
  },

  lane(p) {
    [...$("scene-fixed").children].forEach((b, i) => {
      const f = clamp((p - 0.03 - i * 0.06) / 0.1);
      b.style.setProperty("--flip", `${(1 - f) * 90}deg`);
      b.classList.toggle("on", f > 0.5);
    });
    const t = clamp((p - 0.28) / 0.62), L = lane.len, at = t * L;
    lane.done.style.strokeDasharray = `${L}`; lane.done.style.strokeDashoffset = `${L - at}`;
    const pt = lane.path.getPointAtLength(at);
    lane.dot.setAttribute("cx", pt.x); lane.dot.setAttribute("cy", pt.y);
    lane.dot.style.opacity = t > 0 ? 1 : 0;
    let current = -1;
    lane.nodes.forEach((n, i) => { const on = t > 0 && at >= lane.nodeAt[i] - 1; n.classList.toggle("on", on); if (on) current = i; });
    for (const li of document.querySelectorAll(".services li")) li.classList.toggle("on", Number(li.dataset.node) === current);
  },

  proof(p) {
    const pills = $("scene-proof").children;
    for (let i = 0; i < pills.length; i++) {
      const lit = p >= 0.08 + i * 0.045;
      pills[i].classList.toggle("on", lit && pills[i].dataset.pass === "1");
      pills[i].classList.toggle("bad", lit && pills[i].dataset.pass === "0");
    }
  },
};

// the lane's geometry
const lane = { path: $("lane-path"), done: $("lane-done"), dot: $("lane-dot"), glow: $("lane-glow"), nodes: [...document.querySelectorAll(".lane-node")] };
lane.len = lane.path.getTotalLength();
lane.samples = Array.from({ length: 241 }, (_, i) => { const q = lane.path.getPointAtLength((i / 240) * lane.len); return { x: q.x, y: q.y, l: (i / 240) * lane.len }; });
lane.nodeAt = lane.nodes.map((n) => { const c = n.querySelector("circle"); const x = +c.getAttribute("cx"), y = +c.getAttribute("cy"); return lane.samples.reduce((b, s) => (Math.hypot(s.x - x, s.y - y) < Math.hypot(b.x - x, b.y - y) ? s : b)).l; });
if (finePointer) {
  const svg = $("scene-lane"), tip = $("lane-tip");
  let pending = null;
  svg.addEventListener("pointermove", (e) => {
    pending = e;
    requestAnimationFrame(() => {
      if (!pending) return;
      const m = svg.getScreenCTM().inverse(), q = new DOMPoint(pending.clientX, pending.clientY).matrixTransform(m);
      pending = null;
      const s = lane.samples.reduce((b, s) => ((s.x - q.x) ** 2 + (s.y - q.y) ** 2 < (b.x - q.x) ** 2 + (b.y - q.y) ** 2 ? s : b));
      const near = Math.hypot(s.x - q.x, s.y - q.y) < 70;
      lane.glow.setAttribute("cx", s.x); lane.glow.setAttribute("cy", s.y); lane.glow.style.opacity = near ? 1 : 0;
    });
  });
  svg.addEventListener("pointerleave", () => { lane.glow.style.opacity = 0; });
  for (const n of lane.nodes) {
    n.addEventListener("pointerenter", () => {
      const c = n.querySelector("circle").getBoundingClientRect(), stage = tip.parentElement.getBoundingClientRect();
      tip.textContent = n.dataset.tip; tip.hidden = false;
      tip.style.left = `${c.left + c.width / 2 - stage.left}px`; tip.style.top = `${c.top - stage.top}px`;
    });
    n.addEventListener("pointerleave", () => { tip.hidden = true; });
  }
}

// ---------- scroll engine ----------
const chapters = [...document.querySelectorAll(".chapter[data-scene]")];
const sections = [...document.querySelectorAll("[data-section]")];
const rail = [...document.querySelectorAll("[data-rail]")];
const last = new Map();
let queued = false, force = true;
function kick() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
function invalidate() { force = true; kick(); }
function frame(now) {
  queued = false;
  const vh = innerHeight;
  // hero: drift + pointer + compress as it scrolls away
  if (hero.visible) {
    hero.influence += ((hero.target ?? 0) - hero.influence) * 0.18;
    if (Math.abs((hero.target ?? 0) - hero.influence) < 0.01) hero.influence = hero.target ?? 0;
    drawHero(now);
    if (!reduce) {
      const r = $("s1").getBoundingClientRect(), q = clamp(-r.top / (r.height * 0.9));
      hero.vis.style.transform = `translateY(${q * 90}px) scale(${1 - 0.45 * q})`;
      hero.vis.style.opacity = String(1 - 0.75 * q);
    }
  }
  for (const s of chapters) {
    const r = s.getBoundingClientRect();
    if (r.bottom < -vh || r.top > 2 * vh) continue;
    const p = reduce ? 1 : clamp((vh * 0.6 - r.top) / (r.height - vh * 0.5));
    const key = Math.round(p * 1000);
    if (!force && last.get(s) === key) continue;
    last.set(s, key);
    scenes[s.dataset.scene](p);
  }
  force = false;
  // progress rail
  let active = 0;
  sections.forEach((s, i) => { if (s.getBoundingClientRect().top < vh * 0.45) active = i; });
  rail.forEach((a, i) => (i === active ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current")));
  // keep animating while the hero drifts or eases
  if (hero.visible && (!reduce || hero.influence !== (hero.target ?? 0))) kick();
}
addEventListener("scroll", kick, { passive: true });
addEventListener("resize", invalidate);
document.fonts?.ready.then(invalidate);

// sections reached (anonymous counts) and, with reduced motion, a plain fade-in
const seen = new Set();
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) {
    const n = e.target.dataset.section;
    if (n && !seen.has(n)) { seen.add(n); beacon(`why:section:${n}`); if (n === "7") countProof(); }
    if (reduce) e.target.querySelectorAll(".fade").forEach((f) => f.classList.add("in"));
  }
}, { threshold: 0.25 });
sections.forEach((s) => { io.observe(s); if (reduce) s.querySelectorAll(".chapter-copy, .stage").forEach((f) => f.classList.add("fade")); });

// ---------- live numbers ----------
function countUp(node, to, format = fmt) {
  if (reduce || !Number.isFinite(to)) { node.textContent = format(to); return; }
  const t0 = performance.now(), dur = 900;
  const step = (t) => { const k = clamp((t - t0) / dur); node.textContent = format(Math.round(to * ease(k))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const when = (sec) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function values(s) {
  const by = (arr, k) => arr?.find((x) => x.scheme === k) ?? {};
  const ml = by(s.opsByScheme, "ml-dsa-44"), slh = by(s.opsByScheme, "slh-dsa-sha2-128s");
  const okN = (s.opsByScheme ?? []).reduce((a, x) => a + (x.ok ?? 0), 0), n = (s.opsByScheme ?? []).reduce((a, x) => a + (x.n ?? 0), 0);
  return {
    head: Number(s.head), accounts: s.accounts, accountsMl: by(s.accountsByScheme, "ml-dsa-44").n ?? 0, accountsSlh: by(s.accountsByScheme, "slh-dsa-sha2-128s").n ?? 0,
    sponsoredOps: s.sponsoredOps, successRate: n ? `${Math.round((okN / n) * 1000) / 10}%` : "–",
    checks: s.conformance ? `${s.conformance.passed} of ${s.conformance.total}` : "–",
    gasMl: ml.avgGas, gasSlh: slh.avgGas, sizeMl: ml.avgPackedBytes ? `${fmt(ml.avgPackedBytes)} B` : "–", sizeSlh: slh.avgPackedBytes ? `${fmt(slh.avgPackedBytes)} B` : "–",
  };
}
function fillProof(s, animate) {
  const v = values(s);
  for (const node of document.querySelectorAll("#proof [data-live]")) {
    const x = v[node.dataset.live];
    if (typeof x === "number" && animate) countUp(node, x); else node.textContent = typeof x === "number" ? fmt(x) : x ?? "–";
  }
  const c = s.conformance, pills = $("scene-proof");
  if (c?.results?.length) {
    if (pills.children.length !== c.results.length || pills.dataset.at !== String(c.checked_at)) {
      pills.dataset.at = String(c.checked_at);
      pills.replaceChildren(...c.results.map((r) => {
        const d = document.createElement("span");
        d.className = "pill"; d.dataset.pass = r.pass ? "1" : "0"; d.title = `${r.name}: ${r.pass ? "pass" : "FAIL"}`;
        d.textContent = r.name.replace("ml-dsa-44", "ML-DSA").replace("slh-dsa-sha2-128s", "SLH-DSA").replace("cross-wired: ", "");
        return d;
      }));
      invalidate();
    }
    $("proof-label").textContent = `${c.passed} of ${c.total} passing at block ${fmt(c.block)}, ${when(c.checked_at)}`;
  } else $("proof-label").textContent = "No check has run yet.";
}
function fillTicker(s, animate) {
  const v = values(s), c = s.conformance;
  const parts = [["Block", v.head], [null, v.accounts, "PQ accounts"], [null, v.sponsoredOps, "sponsored ops"]];
  const t = $("ticker");
  t.replaceChildren();
  for (const [pre, n, post] of parts) {
    if (t.childNodes.length) t.append(" · ");
    if (pre) t.append(`${pre} `);
    const b = document.createElement("b"); t.append(b); animate ? countUp(b, n) : (b.textContent = fmt(n));
    if (post) t.append(` ${post}`);
  }
  if (c) { t.append(" · "); const b = document.createElement("b"); b.textContent = `${c.passed}/${c.total}`; t.append(b, " precompile checks passing"); }
}
let firstStatus = true, proofCounted = false;
function countProof() { if (data.status && !proofCounted) { proofCounted = true; fillProof(data.status, true); } }
async function refresh() {
  let s = null;
  try { s = await getJson("/api/status"); } catch {}
  const offline = [$("proof-offline")];
  if (s && s.head) {
    data.status = s;
    try { localStorage.setItem("pqlane:status", JSON.stringify({ at: Math.floor(Date.now() / 1000), s })); } catch {}
    for (const o of offline) o.hidden = true;
    fillTicker(s, firstStatus);
    if (proofCounted) fillProof(s, false); else if (seen.has("7")) countProof(); else fillProof(s, false);
    firstStatus = false;
    return;
  }
  // Offline: say so, with the time of the last check this browser saw. Never show zeros.
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem("pqlane:status")); } catch {}
  const msg = cached ? `Board offline. Last check ${when(cached.s.conformance?.checked_at ?? cached.at)}.` : "Board offline. Live numbers will appear when it's back.";
  $("ticker").textContent = msg;
  $("proof-offline").textContent = msg; $("proof-offline").hidden = false;
  if (cached && !data.status) fillProof(cached.s, false);
}
refresh();
setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 6000);

// ---------- config: limits, chain ID, add network ----------
getJson("/api/config").then((cfg) => {
  data.config = cfg;
  for (const n of document.querySelectorAll("[data-policy]")) if (cfg.policy?.[n.dataset.policy] !== undefined) n.textContent = String(cfg.policy[n.dataset.policy]);
  for (const n of document.querySelectorAll('[data-live="chainId"]')) n.textContent = String(cfg.chainId);
  for (const n of document.querySelectorAll('[data-live="entryPoint"]')) n.textContent = cfg.entryPoint;
}).catch(() => {});

$("add-network").addEventListener("click", async () => {
  beacon("why:add-network");
  const note = $("add-network-note"), cfg = data.config;
  if (!cfg) { note.textContent = "The lane isn't answering right now; try again in a minute."; return; }
  const origin = laneOrigin();
  if (!window.ethereum) { note.textContent = `No browser wallet found. Add it by hand: RPC ${origin}/rpc, chain ID ${cfg.chainId}, currency tBNB.`; return; }
  try {
    await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{
      chainId: `0x${cfg.chainId.toString(16)}`, chainName: "PQLane devnet (unofficial)",
      nativeCurrency: { name: "devnet tBNB", symbol: "tBNB", decimals: 18 },
      rpcUrls: [`${origin}/rpc`], blockExplorerUrls: [`${origin}/explorer`],
    }] });
    note.textContent = "Added. It's read-only in your wallet: post-quantum accounts send through the bundler.";
  } catch (e) {
    note.textContent = e?.code === 4001 ? "Cancelled in your wallet." : `Your wallet refused: ${e?.message ?? e}`;
  }
});

loadBytes();
invalidate();
