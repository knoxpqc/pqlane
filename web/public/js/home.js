// Landing page: the scroll-driven scene, the live quote panel, the size chart, proof and start.
import { getJson, fmt, el, short, fillOrigin, wireCopy, laneOrigin, ecdsaSignature, schemeClass } from "/js/common.js";
import { createScene, W, CORE, LAT, STATIONS, project } from "/js/scene.js";

const $ = (id) => document.getElementById(id);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fine = matchMedia("(hover: hover) and (pointer: fine)").matches && !reduce;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t) => 1 - (1 - t) ** 3;
const beacon = (name) => { try { navigator.sendBeacon("/api/event", name); } catch {} };
const utc = (sec) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const ageText = (t) => { const s = Math.max(0, Math.floor(Date.now() / 1000 - t)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
const hexBytes = (hex) => { const h = hex.replace(/^0x/, ""); const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; };
const pseudo = (n, seed) => Uint8Array.from({ length: n }, (_, i) => ((Math.sin(i * 12.9898 + seed) * 43758.5453) % 1 + 1) % 1 * 256 | 0);
if (reduce) document.documentElement.classList.add("rm");
const sizes = { ecdsa: pseudo(65, 3), ml: pseudo(3732, 1), slh: pseudo(7888, 2), real: false, f: -1 };

fillOrigin();
wireCopy();

// ---------- scene ----------
const sections = [...document.querySelectorAll("[data-stage]")];
const rail = [...document.querySelectorAll("[data-rail]")];
const phone = innerWidth < 700, low = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
const count = phone ? 6000 : low ? 8000 : 13000;
const labels = [...document.querySelectorAll("#scene-labels [data-anchor]")].map((node) => ({ node, a: node.dataset.anchor, o: -1 }));
const anchor = { "lat-ml": [LAT.ml[0] - 0.3, 2.05, 0], "lat-slh": [LAT.slh[0] - 0.4, 2.05, 0], "core-ml": [CORE.ml[0] - 0.55, -1.85, 0], "core-slh": [CORE.slh[0] - 0.55, -1.85, 0] };
STATIONS.forEach((z, i) => (anchor[`st-${i}`] = [1.97, 1.36, z]));

function placeLabels({ cam, u, w, h, rot }) {
  const show = w >= 700;
  for (const L of labels) {
    let v = anchor[L.a], o = 0;
    if (L.a === "curve") { const c = [0.95, -1.95, 0]; v = [rot.rc[0] * c[0] + rot.rc[3] * c[1], rot.rc[1] * c[0] + rot.rc[4] * c[1], rot.rc[2] * c[0] + rot.rc[5] * c[1]]; o = 1 - W(1, u); }
    else if (L.a.startsWith("lat")) o = W(2, u) * (1 - W(3, u));
    else if (L.a.startsWith("core")) o = W(3, u) * (1 - W(4, u));
    else o = W(4, u) * (1 - W(6, u));
    const q = show && o > 0.01 ? project(cam, v, w, h) : null;
    if (q && L.a.startsWith("st")) o *= clamp((q.z - 1.5) / 2) * (1 - clamp((q.z - 9) / 5));
    if (!q || o < 0.02) { if (L.o !== 0) { L.node.style.opacity = "0"; L.o = 0; } continue; }
    L.node.style.transform = `translate3d(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px,0)`;
    if (Math.abs(L.o - o) > 0.01) { L.node.style.opacity = o.toFixed(2); L.o = o; }
  }
}

let scene = null;
try {
  scene = createScene($("scene"), { count, reduced: reduce, onFrame: placeLabels });
  document.documentElement.classList.add(`scene-${scene.kind}`);
} catch (e) {
  try { scene = createScene($("scene"), { count: 5000, reduced: true, force2d: true, onFrame: placeLabels }); document.documentElement.classList.add("scene-2d"); } catch { document.documentElement.classList.add("scene-none"); }
}

// u runs 0..6: section i spans [i, i+1) as its top passes the top of the viewport (under the header)
let tops = [], headOff = 0;
function measure() {
  headOff = document.querySelector(".site-top")?.offsetHeight ?? 0;
  tops = sections.map((s) => s.getBoundingClientRect().top + scrollY);
  tops.push(document.documentElement.scrollHeight);
}
function progress() {
  const y = scrollY + headOff;
  if (reduce) { // no scrubbing: snap to the section that fills most of the screen
    const mid = scrollY + innerHeight * 0.5;
    let i = 0; for (let k = 0; k < sections.length; k++) if (tops[k] <= mid) i = k;
    return i;
  }
  let i = 0; for (let k = 0; k < sections.length; k++) if (tops[k] <= y + innerHeight * 0.001) i = k;
  return clamp(i + (y - tops[i]) / Math.max(1, tops[i + 1] - tops[i]), 0, 6);
}
let lastActive = -1, ticking = false;
function onScroll() {
  ticking = false;
  const u = progress();
  scene?.set(u);
  const active = Math.min(6, Math.floor(u + (reduce ? 0 : 0.15)));
  if (active !== lastActive) { lastActive = active; rail.forEach((a, i) => (i === active ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current"))); }
  drawSizes(reduce ? 1 : clamp((u - 1.96) / 0.45));
}
const queue = () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } };
addEventListener("scroll", queue, { passive: true });
addEventListener("resize", () => { measure(); queue(); });
new ResizeObserver(() => { measure(); queue(); }).observe(document.body);
document.fonts?.ready.then(() => { measure(); queue(); });
measure(); onScroll();

if (fine && scene) {
  addEventListener("pointermove", (e) => scene.pointer((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2, true), { passive: true });
  document.addEventListener("pointerleave", () => scene.pointer(0, 0, false));
}

// section reach: one count per section per page view
const seen = new Set();
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) {
    const n = e.target.dataset.stage;
    if (!seen.has(n)) { seen.add(n); beacon(`land:section:${n}`); if (n === "6") countProof(); }
  }
}, { threshold: [0, 0.2], rootMargin: "0px 0px -30% 0px" });
sections.forEach((s) => io.observe(s));

// ---------- the size chart: one cell per byte, to scale, filled at one byte rate as you scroll ----------
function drawSizes(f) {
  const c = $("sizes");
  if (!c || (Math.abs(f - sizes.f) < 0.004 && c.width)) return;
  sizes.f = f;
  const w = c.clientWidth, dpr = Math.min(2, devicePixelRatio || 1), maxH = Math.max(130, Math.min(230, innerHeight * 0.21));
  const bands = [["ecdsa", "123,132,145"], ["ml", "143,178,255"], ["slh", "200,166,255"]], gapY = 8;
  let pitch = 2;
  for (const p of [6, 5, 4, 3.5, 3, 2.5, 2]) { const cols = Math.floor(w / p); const hh = bands.reduce((s, [k]) => s + Math.ceil(sizes[k].length / cols) * p, 0) + gapY * 2; if (hh <= maxH) { pitch = p; break; } }
  const cols = Math.floor(w / pitch), H = bands.reduce((s, [k]) => s + Math.ceil(sizes[k].length / cols) * pitch, 0) + gapY * 2;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(H * dpr); c.style.height = `${H}px`; }
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, H);
  const shownBytes = f * 7888, s = pitch >= 3 ? pitch - 1 : pitch - 0.5;
  let y0 = 0;
  for (const [k, rgb] of bands) {
    const b = sizes[k], n = Math.min(b.length, Math.round(k === "ecdsa" ? b.length : shownBytes));
    const rows = Math.ceil(b.length / cols);
    ctx.fillStyle = "rgba(255,255,255,0.025)"; ctx.fillRect(0, y0, Math.min(cols, b.length) * pitch, rows * pitch);
    for (let i = 0; i < n; i++) { ctx.fillStyle = `rgba(${rgb},${(0.22 + (b[i] / 255) * 0.78).toFixed(2)})`; ctx.fillRect((i % cols) * pitch, y0 + Math.floor(i / cols) * pitch, s, s); }
    y0 += rows * pitch + gapY;
  }
}
async function loadSizes() {
  const [ml, slh] = await Promise.all(["ml-dsa-44", "slh-dsa-sha2-128s"].map((s) => getJson(`/api/signature?scheme=${s}`).catch(() => null)));
  if (ml?.signature) sizes.ml = hexBytes(ml.signature);
  if (slh?.signature) sizes.slh = hexBytes(slh.signature);
  const carrier = ml ?? slh;
  if (carrier?.txHash) { const e = await ecdsaSignature(carrier.txHash).catch(() => null); if (e) sizes.ecdsa = hexBytes(e); }
  const src = $("sizes-src");
  src.replaceChildren();
  if (ml || slh) { src.append("from blocks "); [ml, slh].filter(Boolean).forEach((x, i) => src.append(...(i ? [", "] : []), el("a", { href: `/explorer?q=${x.userOpHash}` }, fmt(x.block)))); }
  else src.textContent = "illustrative bytes; board offline";
  sizes.f = -1; queue();
}
loadSizes();

// ---------- live numbers ----------
const data = { status: null, cached: false };
const health = { head: 0, samples: [] };
const by = (arr, k) => arr?.find((x) => x.scheme === k) ?? {};
function values(s) {
  const ml = by(s.opsByScheme, "ml-dsa-44"), slh = by(s.opsByScheme, "slh-dsa-sha2-128s");
  const ok = (s.opsByScheme ?? []).reduce((a, x) => a + (x.ok ?? 0), 0), n = (s.opsByScheme ?? []).reduce((a, x) => a + (x.n ?? 0), 0);
  return {
    head: Number(s.head), accounts: s.accounts, sponsoredOps: s.sponsoredOps,
    accountsSplit: `${fmt(by(s.accountsByScheme, "ml-dsa-44").n ?? 0)} ML · ${fmt(by(s.accountsByScheme, "slh-dsa-sha2-128s").n ?? 0)} SLH`,
    ops24h: s.ops24h !== undefined ? `${fmt(s.ops24h)} in the last 24 h` : "",
    successRate: n ? `${(Math.floor((ok / n) * 1000) / 10).toFixed(1)}%` : "–", okOf: n ? `${fmt(ok)} of ${fmt(n)} succeeded` : "",
    checks: s.conformance ? `${s.conformance.passed}/${s.conformance.total}` : "–",
    gasMl: ml.avgGas ? fmt(ml.avgGas) : "–", gasSlh: slh.avgGas ? fmt(slh.avgGas) : "–",
    sizeMl: ml.avgPackedBytes ? `${fmt(ml.avgPackedBytes)} B` : "–", sizeSlh: slh.avgPackedBytes ? `${fmt(slh.avgPackedBytes)} B` : "–",
  };
}
function countUp(node, to) {
  if (reduce || !Number.isFinite(to)) { node.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const k = clamp((t - t0) / 1100); node.textContent = fmt(Math.round(to * ease(k))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function fillQuote(s) {
  const v = values(s);
  if (!health.head) $("q-head").textContent = fmt(v.head);
  $("q-acc").textContent = fmt(v.accounts);
  $("q-ops").textContent = fmt(v.sponsoredOps);
  $("q-rate").textContent = v.successRate;
  const c = s.conformance, q = $("q-checks");
  q.textContent = v.checks;
  q.className = `num ${c ? (c.passed === c.total ? "pass" : "fail") : ""}`;
  $("q-gas-ml").textContent = v.gasMl; $("q-gas-slh").textContent = v.gasSlh;
  $("q-size-ml").textContent = v.sizeMl; $("q-size-slh").textContent = v.sizeSlh;
}
let proofCounted = false;
function fillProof(s, animate) {
  const v = values(s);
  for (const node of document.querySelectorAll("#proof-stats [data-live]")) {
    const x = v[node.dataset.live];
    if (node.dataset.live === "head" && health.head && !data.cached) { node.textContent = fmt(health.head); continue; }
    if (typeof x === "number" && animate) countUp(node, x); else node.textContent = typeof x === "number" ? fmt(x) : x || " ";
  }
  const c = s.conformance, m = $("matrix");
  if (c?.results?.length) {
    if (m.dataset.at !== String(c.checked_at)) {
      m.dataset.at = String(c.checked_at);
      m.replaceChildren(...c.results.map((r) => {
        const kind = r.name.startsWith("ml-dsa") ? "ml" : r.name.startsWith("slh") ? "slh" : "x";
        const name = r.name.replace(/^ml-dsa-44 /, "").replace(/^slh-dsa-sha2-128s /, "").replace(/^cross-wired: /, "cross-wired: ");
        return el("li", { class: `cell ${r.pass ? "ok" : "bad"} ${kind}`, title: r.name },
          el("span", { class: "cell-k" }, kind === "ml" ? "0x71" : kind === "slh" ? "0x72" : "x"),
          el("span", { class: "cell-n" }, name),
          el("span", { class: "cell-r" }, r.pass ? "pass" : "fail", r.precompile_gas ? el("small", {}, ` ${fmt(r.precompile_gas)} gas`) : ""));
      }));
    }
    $("checks-meta").replaceChildren(el("b", { class: c.passed === c.total ? "pass" : "fail" }, `${c.passed}/${c.total}`), ` · block ${fmt(c.block)} · ${utc(c.checked_at).slice(11)}`);
  } else { m.replaceChildren(el("li", { class: "cell-empty" }, "No check has run yet.")); $("checks-meta").textContent = ""; }
}
function countProof() { if (data.status && !proofCounted) { proofCounted = true; fillProof(data.status, !data.cached); } }

function offline(cached) {
  const when = cached ? utc(cached.s.conformance?.checked_at ?? cached.at) : null;
  const msg = cached ? `Board offline. Last check ${when}.` : "Board offline. Live numbers will appear when it's back.";
  $("q-state").textContent = "offline"; $("q-dot").dataset.state = "down";
  $("q-foot").textContent = cached ? `· offline, showing last check ${when}` : "· offline";
  $("proof-offline").textContent = msg; $("proof-offline").hidden = false;
  document.querySelector(".quote").classList.add("is-offline");
}
async function refresh() {
  let s = null;
  try { s = await getJson("/api/status"); } catch {}
  if (s && s.head) {
    data.status = s; data.cached = false;
    try { localStorage.setItem("pqlane:status", JSON.stringify({ at: Math.floor(Date.now() / 1000), s })); } catch {}
    $("q-state").textContent = "live"; $("q-dot").dataset.state = "up"; $("q-foot").textContent = "· refreshed every 6 s";
    $("proof-offline").hidden = true; document.querySelector(".quote").classList.remove("is-offline");
    fillQuote(s);
    if (proofCounted) fillProof(s, false); else if (seen.has("6")) countProof(); else fillProof(s, false);
    return;
  }
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem("pqlane:status")); } catch {}
  offline(cached);
  if (cached?.s && !data.status) { data.status = cached.s; data.cached = true; fillQuote(cached.s); fillProof(cached.s, false); }
  else if (!cached) for (const id of ["q-head", "q-acc", "q-ops", "q-rate", "q-checks", "q-gas-ml", "q-gas-slh", "q-size-ml", "q-size-slh"]) $(id).textContent = "–";
}
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 6000);

// the ticking head and its cadence, from /api/health every 2 s
async function tick() {
  let h = null;
  try { h = await (await fetch("/api/health", { cache: "no-store" })).json(); } catch {}
  if (!h?.head) return;
  const head = Number(h.head), node = $("q-head");
  if (health.head && head !== health.head) { node.classList.remove("flash"); void node.offsetWidth; node.classList.add("flash"); }
  if (health.head) { health.samples.push(Math.max(0, head - health.head)); if (health.samples.length > 48) health.samples.shift(); }
  health.head = head;
  node.textContent = fmt(head);
  $("q-age").textContent = `${h.secondsSinceBlock ?? 0} s since last block`;
  const ph = document.querySelector('#proof-stats [data-live="head"]');
  if (ph && !data.cached && proofCounted) ph.textContent = fmt(head);
  spark();
}
function spark() {
  const c = $("q-spark"), s = health.samples, dpr = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
  if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const max = Math.max(4, ...s), bw = w / 48;
  ctx.fillStyle = "rgba(147,154,166,0.14)"; ctx.fillRect(0, h - 1, w, 1);
  s.forEach((v, i) => { const bh = Math.max(1, (v / max) * (h - 6)), x = w - (s.length - i) * bw; ctx.fillStyle = i === s.length - 1 ? "#ff5b1f" : "rgba(235,232,225,0.5)"; ctx.fillRect(x + 1, h - bh, Math.max(1, bw - 2), bh); });
}
tick();
setInterval(() => { if (!document.hidden) tick(); }, 2000);

// ---------- operations: the trade table and the packets in the lane ----------
const typeOf = (o) => (o.created ? "Create + transfer" : "Transfer");
async function ops() {
  let list = null;
  try { list = await getJson("/api/ops?limit=24"); } catch {}
  const body = $("trades");
  if (!Array.isArray(list)) { if (!body.dataset.ok) body.replaceChildren(el("tr", {}, el("td", { colspan: "7", class: "muted" }, "Board offline. Operations will show here when it's back."))); return; }
  scene?.ops(list);
  body.dataset.ok = "1";
  if (!list.length) { body.replaceChildren(el("tr", {}, el("td", { colspan: "7", class: "muted" }, "No operations yet. ", el("a", { href: "/try" }, "Send the first one")))); return; }
  body.replaceChildren(...list.slice(0, 8).map((o) => el("tr", {},
    el("td", {}, el("span", { class: `dot ${schemeClass(o.scheme)}`, "aria-hidden": "true" }), o.scheme === "slh-dsa-sha2-128s" ? "SLH-DSA" : "ML-DSA-44"),
    el("td", {}, typeOf(o), o.success ? "" : el("span", { class: "fail" }, " failed")),
    el("td", { class: "num" }, fmt(o.actual_gas_used)),
    el("td", { class: "num" }, fmt(o.packed_bytes)),
    el("td", { class: "num" }, fmt(o.block)),
    el("td", { class: "num" }, ageText(o.block_time)),
    el("td", {}, el("a", { href: `/explorer?q=${o.user_op_hash}`, class: "hex" }, short(o.user_op_hash, 6, 4))))));
}
ops();
setInterval(() => { if (!document.hidden) ops(); }, 15000);

// ---------- config: chain ID, EntryPoint, limits; add network; copy rows ----------
let cfg = null;
getJson("/api/config").then((c) => {
  cfg = c;
  for (const n of document.querySelectorAll("[data-policy]")) if (c.policy?.[n.dataset.policy] !== undefined) n.textContent = String(c.policy[n.dataset.policy]);
  for (const n of document.querySelectorAll("[data-cfg]")) if (c[n.dataset.cfg] !== undefined) n.textContent = String(c[n.dataset.cfg]);
}).catch(() => {});

$("add-network").addEventListener("click", async () => {
  const note = $("add-network-note");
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
  } catch (e) { note.textContent = e?.code === 4001 ? "Cancelled in your wallet." : `Your wallet refused: ${e?.message ?? e}`; }
});

for (const b of document.querySelectorAll("[data-copy]")) {
  b.addEventListener("click", async () => {
    const src = b.closest("div").querySelector("[data-copy-src]");
    try { await navigator.clipboard.writeText(src.textContent.trim()); b.textContent = "Copied"; } catch { b.textContent = "Select it"; }
    setTimeout(() => (b.textContent = "Copy"), 1600);
  });
}
