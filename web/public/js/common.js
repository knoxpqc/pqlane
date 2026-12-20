// ---------- language: English at /, Simplified Chinese at /zh/ ----------
export const LANG = document.documentElement.lang.toLowerCase().startsWith("zh") ? "zh" : "en";
/** Pick the string for the page language: t("Copy", "复制"). */
export const t = (en, zh) => (LANG === "zh" && zh !== undefined ? zh : en);
/** A site path in the page language: link("/explorer?q=0x…") → "/zh/explorer?q=0x…" on Chinese pages. */
export const link = (p) => (LANG === "zh" && /^\/(try|board|explorer|docs|terms|token)?([?#]|$)/.test(p) ? `/zh${p === "/" ? "/" : p}` : p);
/** Date in the page language, UTC: "Dec 13, 2026" / "2026年12月13日". */
export const dateText = (sec) => new Date(sec * 1000).toLocaleDateString(LANG === "zh" ? "zh-CN" : "en-US", { year: "numeric", month: LANG === "zh" ? "long" : "short", day: "numeric", timeZone: "UTC" });

// Shared helpers for PQLane pages. No dependencies.
export async function getJson(path) {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

export async function rpc(method, params = []) {
  const res = await fetch("/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

export const fmt = (n) => (n === null || n === undefined ? "–" : Number(n).toLocaleString("en-US"));
export const short = (h, a = 6, b = 4) => (h && h.length > a + b + 2 ? `${h.slice(0, a + 2)}…${h.slice(-b)}` : h ?? "");
export const ago = (sec) => (sec < 60 ? t(`${sec} s ago`, `${sec} 秒前`) : sec < 3600 ? t(`${Math.round(sec / 60)} min ago`, `${Math.round(sec / 60)} 分钟前`) : t(`${Math.round(sec / 3600)} h ago`, `${Math.round(sec / 3600)} 小时前`));
export const schemeLabel = (s) => ({ "ml-dsa-44": "ML-DSA-44", "slh-dsa-sha2-128s": "SLH-DSA-SHA2-128s" })[s] ?? t("Unknown", "未知");
export const schemeClass = (s) => ({ "ml-dsa-44": "ml", "slh-dsa-sha2-128s": "slh" })[s] ?? "ecdsa";

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

export const explorerLink = (hash, text) => el("a", { href: link(`/explorer?q=${hash}`), class: "hex" }, text ?? short(hash, 8, 6));

/** The lane's public address: set at build time (SITE_URL), else wherever this page was opened. */
export const laneOrigin = () => document.querySelector('meta[name="pqlane-origin"]')?.content || location.origin;

/** Fill elements with class "lane-origin" with the lane's public address (used in copyable commands). */
export function fillOrigin() {
  for (const n of document.querySelectorAll(".lane-origin")) n.textContent = laneOrigin();
}

/** Add copy buttons to .copyable blocks. */
export function wireCopy() {
  for (const block of document.querySelectorAll(".copyable")) {
    const pre = block.querySelector("pre");
    const btn = el("button", { type: "button", class: "copy-btn" }, t("Copy", "复制"));
    btn.addEventListener("click", async () => {
      const text = [...pre.childNodes].filter((n) => !(n.classList && n.classList.contains("c"))).map((n) => n.textContent).join("").trim();
      try { await navigator.clipboard.writeText(text); btn.textContent = t("Copied", "已复制"); } catch { btn.textContent = t("Select and copy", "请手动复制"); }
      setTimeout(() => (btn.textContent = t("Copy", "复制")), 1600);
    });
    block.append(btn);
  }
}

/** Draw bytes as a grid: one cell per byte, opacity = byte value. */
export function drawBytes(canvas, hex, color, cols) {
  const bytes = hex.startsWith("0x") ? hex.slice(2) : hex;
  const n = bytes.length / 2;
  const rows = Math.ceil(n / cols);
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(cols, rows);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let i = 0; i < cols * rows; i++) {
    const v = i < n ? parseInt(bytes.slice(i * 2, i * 2 + 2), 16) : -1;
    const a = v < 0 ? 0 : 0.16 + (v / 255) * 0.84;
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = Math.round(a * 255);
  }
  ctx.putImageData(img, 0, 0);
  return { n, rows };
}

// ---------- byte field: one square per byte, the same scale on every page ----------
export const COLORS = { ecdsa: "#7b8491", ml: "#8fb2ff", slh: "#c8a6ff" };
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const hexBytes = (hex) => { const h = hex.startsWith("0x") ? hex.slice(2) : hex; const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return b; };

/** The cell pitch (CSS px) for a field of this width; every band in a field shares it. */
export function fieldPitch(width) { return width >= 760 ? 6 : width >= 480 ? 4 : 3; }

/**
 * Render bands of bytes, one square per byte, at one shared pitch.
 * bands: [{ label, note, hex, kind: "ecdsa" | "ml" | "slh" }]. All bands fill at the same
 * byte rate, so a longer fill means a bigger signature.
 */
export function byteField(root, bands, { rate = 9000, animate = true } = {}) {
  root.classList.add("field");
  const items = bands.map((b) => {
    const bytes = hexBytes(b.hex);
    const canvas = el("canvas", { "aria-hidden": "true" });
    const label = el("div", { class: "band-label" },
      el("span", { class: "band-name" }, el("span", { class: `dot ${b.kind}` }), b.label),
      el("span", { class: "band-n" }, t(`${fmt(bytes.length)} bytes`, `${fmt(bytes.length)} 字节`)));
    if (b.note) label.append(el("span", { class: "band-note" }, b.note));
    const scaleNote = el("span", { class: "band-note band-scale", hidden: "" }, t("Drawn larger than the others so it stays visible", "为便于查看，此项按放大比例绘制"));
    label.append(scaleNote);
    return { ...b, bytes, canvas, scaleNote, row: el("div", { class: "band" }, label, el("div", { class: "band-cells" }, canvas)) };
  });
  root.replaceChildren(...items.map((i) => i.row));
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", items.map((i) => t(`${i.label}: ${fmt(i.bytes.length)} bytes`, `${i.label}：${fmt(i.bytes.length)} 字节`)).join(t("; ", "；")) + t(". One square per byte.", "。每个方块代表一个字节。"));

  const draw = (fraction) => {
    const width = items[0].canvas.parentElement.clientWidth;
    const shared = fieldPitch(root.clientWidth);
    const dpr = window.devicePixelRatio || 1;
    for (const it of items) {
      // ECDSA is only 65 cells; on narrow screens give it a minimum cell size and say so.
      const pitch = it.kind === "ecdsa" ? Math.max(shared, 6) : shared;
      it.scaleNote.hidden = pitch === shared;
      const cols = Math.max(1, Math.floor(width / pitch));
      const gap = pitch >= 4 ? 1 : 0;
      const rows = Math.ceil(it.bytes.length / cols);
      const c = it.canvas;
      if (c.width !== Math.round(cols * pitch * dpr) || c.height !== Math.round(rows * pitch * dpr)) {
        c.width = Math.round(cols * pitch * dpr); c.height = Math.round(rows * pitch * dpr);
        c.style.width = `${cols * pitch}px`; c.style.height = `${rows * pitch}px`;
      }
      const ctx = c.getContext("2d");
      const shown = Math.min(it.bytes.length, Math.round(fraction(it.bytes.length)));
      ctx.clearRect(0, 0, c.width, c.height);
      const [r, g, b] = [1, 3, 5].map((k) => parseInt(COLORS[it.kind].slice(k, k + 2), 16));
      const s = (pitch - gap) * dpr;
      for (let i = 0; i < shown; i++) {
        const a = 0.16 + (it.bytes[i] / 255) * 0.84;
        ctx.fillStyle = `rgba(${r},${g},${b},${a.toFixed(3)})`;
        ctx.fillRect((i % cols) * pitch * dpr, Math.floor(i / cols) * pitch * dpr, s, s);
      }
    }
  };
  const all = () => draw((n) => n);
  if (!animate || reducedMotion()) all();
  else {
    const t0 = performance.now();
    const tick = (t) => {
      const bytesSoFar = ((t - t0) / 1000) * rate;
      draw((n) => Math.min(n, bytesSoFar));
      if (items.some((i) => bytesSoFar < i.bytes.length)) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  let pending;
  const ro = new ResizeObserver(() => { cancelAnimationFrame(pending); pending = requestAnimationFrame(all); });
  ro.observe(root);
  return { redraw: all };
}

/** The 65-byte ECDSA signature (r, s, v) of a transaction on this chain. */
export async function ecdsaSignature(txHash) {
  const tx = await rpc("eth_getTransactionByHash", [txHash]);
  const v = tx.yParity !== undefined ? 27 + Number(tx.yParity) : Number(tx.v);
  const pad = (h) => h.slice(2).padStart(64, "0");
  return `0x${pad(tx.r)}${pad(tx.s)}${v.toString(16).padStart(2, "0")}`;
}

/** Split a PQ signature field (public key + signature) into its parts. */
export const PK_BYTES = { "ml-dsa-44": 1312, "slh-dsa-sha2-128s": 32 };
export function splitField(scheme, hex) {
  const k = PK_BYTES[scheme] * 2;
  const h = hex.slice(2);
  return { publicKey: `0x${h.slice(0, k)}`, signature: `0x${h.slice(k)}` };
}

/** Show a banner on every page while the lane can't serve users (chain stalled, bundler down). */
/** Header status dot and the footer's "running since" line, from /api/health. */
function laneStatus(h) {
  const s = document.getElementById("lane-status");
  if (s) {
    const up = !!(h && h.ok);
    s.dataset.state = up ? "up" : "down";
    s.querySelector(".lane-status-text").textContent = up ? t("Live", "运行中") : t("Down", "故障");
    s.title = up && h.head ? t(`Devnet is producing blocks: latest ${Number(h.head).toLocaleString("en-US")}, ${h.secondsSinceBlock ?? 0} s ago`, `开发网正在出块：最新区块 ${Number(h.head).toLocaleString("en-US")}，${h.secondsSinceBlock ?? 0} 秒前`) : t("Devnet is down right now. See the board.", "开发网当前故障，请查看看板。");
    s.setAttribute("aria-label", up ? t("Devnet status: live. Open the board", "开发网状态：运行中。打开看板") : t("Devnet status: down. Open the board", "开发网状态：故障。打开看板"));
  }
  const since = document.getElementById("lane-since");
  if (since && h && h.since) {
    const date = dateText(h.since);
    since.textContent = t(`This devnet has been running since ${date} (its last reset). It may reset again without notice; a reset erases balances and history.`,
      `本开发网自 ${date}（上次重置）起运行。它可能随时再次重置，重置会清空所有余额和历史记录。`);
    since.hidden = false;
  }
}

/** The gateway's plain-language problem, in the page language. */
function problemText(p) {
  if (LANG !== "zh" || !p) return p;
  if (p === "The gateway can't reach the devnet node") return "网关无法连接开发网节点";
  if (p === "The bundler is down") return "打包器（Bundler）已停止";
  const m = /^The devnet hasn't produced a block for (\d+) (min|h)$/.exec(p);
  if (m) return `开发网已有 ${m[1]} ${m[2] === "min" ? "分钟" : "小时"}没有出块`;
  return p;
}

async function laneBanner() {
  let h = null;
  try { h = await (await fetch("/api/health", { cache: "no-store" })).json(); } catch {}
  laneStatus(h);
  let bar = document.getElementById("lane-down");
  if (h && h.ok) { bar?.remove(); return; }
  if (!bar) {
    bar = el("div", { id: "lane-down", class: "lane-down", role: "status" }, el("div", { class: "wrap" }));
    document.querySelector(".ribbon")?.after(bar) ?? document.body.prepend(bar);
  }
  const msg = h ? `${problemText(h.problem)}${t(".", "。")}` : t("The PQLane server isn't answering.", "PQLane 服务器没有响应。");
  bar.firstChild.replaceChildren(el("strong", {}, t("PQLane is down right now. ", "PQLane 当前故障。")),
    `${msg} ${t("Trying it here or with the command-line client will fail until it's back. ", "恢复之前，在此体验或使用命令行客户端都会失败。")}`,
    ...(/\/board$/.test(location.pathname) ? [] : [el("a", { href: link("/board") }, t("See the board", "查看看板"))]));
}
if (!window.__pqlaneBanner) {
  window.__pqlaneBanner = true;
  laneBanner();
  setInterval(laneBanner, 30_000);
}

// ---------- live tape under the header: latest operations, like a trade tape ----------
const schemeShort = (s) => ({ "ml-dsa-44": "ML-DSA-44", "slh-dsa-sha2-128s": "SLH-DSA" })[s] ?? s;
const sinceText = (ts) => { const s = Math.max(0, Math.floor(Date.now() / 1000 - ts)); return s < 60 ? t(`${s}s ago`, `${s}秒前`) : s < 3600 ? t(`${Math.floor(s / 60)}m ago`, `${Math.floor(s / 60)}分钟前`) : s < 86400 ? t(`${Math.floor(s / 3600)}h ago`, `${Math.floor(s / 3600)}小时前`) : t(`${Math.floor(s / 86400)}d ago`, `${Math.floor(s / 86400)}天前`); };
let tapeKey = "";
async function tape() {
  const run = document.getElementById("tape-run");
  if (!run) return;
  const [ops, st] = await Promise.all([getJson("/api/ops?limit=24").catch(() => null), getJson("/api/health").catch(() => null)]);
  if (st?.head) document.getElementById("tape-block").textContent = `#${Number(st.head).toLocaleString("en-US")}`;
  if (!Array.isArray(ops)) { if (!tapeKey) run.replaceChildren(el("span", { class: "tape-empty" }, t("Operations will show here when the board is back.", "看板恢复后，这里会显示最新操作。"))); return; }
  if (!ops.length) { run.replaceChildren(el("span", { class: "tape-empty" }, t("No operations yet. Send the first one from Try it.", "还没有操作。去「立即体验」发送第一笔吧。"))); return; }
  const key = ops.map((o) => o.user_op_hash).join();
  const item = (o) => el("a", { class: "tape-item", href: link(`/explorer?q=${o.user_op_hash}`), tabindex: "-1" },
    el("span", { class: `dot ${schemeClass(o.scheme)}` }),
    el("span", { class: "k" }, schemeShort(o.scheme)),
    o.created ? t("account created", "创建账户") : t("transfer", "转账"),
    el("span", {}, `${fmt(o.actual_gas_used)} gas`),
    el("span", {}, `${fmt(o.packed_bytes)} B`),
    el("span", { class: o.success ? "ok" : "bad" }, o.success ? t("✓ ok", "✓ 成功") : t("✕ failed", "✕ 失败")),
    el("span", {}, `#${fmt(o.block)}`),
    el("span", { class: "tape-age", "data-t": String(o.block_time) }, sinceText(o.block_time)));
  if (key !== tapeKey) {
    tapeKey = key;
    // two copies so the loop is seamless; the second copy is hidden from assistive tech
    const a = el("div", { class: "tape-set" }, ...ops.map(item));
    const b = el("div", { class: "tape-set", "aria-hidden": "true" }, ...ops.map(item));
    a.style.display = b.style.display = "flex";
    run.replaceChildren(a, b);
    run.style.setProperty("--tape-dur", `${Math.max(40, ops.length * 4.5)}s`);
  } else for (const n of run.querySelectorAll(".tape-age")) n.textContent = sinceText(Number(n.dataset.t));
}
if (!window.__pqlaneTape) {
  window.__pqlaneTape = true;
  tape();
  setInterval(() => { if (document.visibilityState === "visible") tape(); }, 15_000);
}

// ---------- anonymous counts: elements with data-event post their name once per click ----------
if (!window.__pqlaneEvents) {
  window.__pqlaneEvents = true;
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-event]");
    if (!t) return;
    if (t.classList.contains("copyable") && !e.target.closest(".copy-btn")) return;
    try { navigator.sendBeacon("/api/event", t.dataset.event); } catch {}
  });
}
