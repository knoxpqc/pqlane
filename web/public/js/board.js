import { getJson, fmt, short, ago, el, explorerLink, schemeLabel, schemeClass } from "/js/common.js";

const $ = (id) => document.getElementById(id);
const TRUE = "0x" + "0".repeat(63) + "1";
const word = (r) => (r === TRUE ? "true" : r === "0x" + "0".repeat(64) ? "false" : r === "0x" ? "empty" : r ?? "error");
const LIMIT = 8192;
const SCALE = 10000; // bytes across a size chart
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19);
const schemeShort = (s) => ({ "ml-dsa-44": "ML-DSA-44", "slh-dsa-sha2-128s": "SLH-DSA" })[s] ?? schemeLabel(s);
const sinceShort = (t) => { const s = Math.max(0, Math.floor(Date.now() / 1000 - t)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 86400)}d`; };

/** Set text; when it changed (and motion is allowed) flash the element once. */
function setLive(node, text, flash = false) {
  if (node.textContent === text) return;
  const had = node.textContent && node.textContent !== "…";
  node.textContent = text;
  if (flash && had && !reduced()) { node.classList.remove("flash"); void node.offsetWidth; node.classList.add("flash"); }
}

function feed(state, text) {
  $("feed-state").dataset.state = state;
  $("feed-text").textContent = text;
}

// ---------- size bars: one shared scale with gridlines ----------
function bars(container, rows, { limit = false } = {}) {
  const axis = el("div", { class: "axis", "aria-hidden": "true" });
  for (const v of [0, 2000, 4000, 6000, 8000, 10000]) {
    const t = el("span", { class: "axis-t" }, v ? `${v / 1000}k` : "0");
    t.style.left = `${(v / SCALE) * 100}%`;
    axis.append(t);
  }
  container.replaceChildren(...rows.map(({ label, value, cls, note }) => {
    const track = el("div", { class: "track", role: "img", "aria-label": `${label}: ${fmt(value)} bytes${limit ? `, ${value > LIMIT ? `${fmt(value - LIMIT)} over` : `${fmt(LIMIT - value)} under`} the 8,192-byte limit` : ""}` });
    const fill = el("div", { class: `fill ${cls}` });
    fill.style.width = `${Math.max(0.35, (value / SCALE) * 100)}%`;
    track.append(fill);
    if (limit) { const l = el("div", { class: "limit" }); l.style.left = `${(LIMIT / SCALE) * 100}%`; track.append(l); }
    const delta = limit ? el("span", { class: `delta ${value > LIMIT ? "over" : ""}` }, value > LIMIT ? `+${fmt(value - LIMIT)} over` : `${fmt(LIMIT - value)} under`) : note ? el("span", { class: "delta" }, note) : "";
    return el("div", { class: "sizebar" },
      el("span", { class: "sb-label" }, el("span", { class: `dot ${cls}` }), label),
      track,
      el("span", { class: "sb-value num" }, el("span", {}, fmt(value), el("small", {}, " B")), delta));
  }), axis);
}

// ---------- precompile checks ----------
const GROUPS = [
  ["ML-DSA-44", "0x71", (r) => r.name.startsWith("ml-dsa")],
  ["SLH-DSA-SHA2-128s", "0x72", (r) => r.name.startsWith("slh-dsa")],
  ["Cross-wired inputs", "0x71 / 0x72", (r) => r.name.startsWith("cross")],
];
const caseName = (r) => r.name.replace(/^(ml-dsa-44|slh-dsa-sha2-128s|cross-wired:)\s*/, "");
const openChecks = new Set();
let confKey = "";

function checkCell(r) {
  const gas = r.precompile_gas !== undefined ? `${fmt(r.precompile_gas)} of ${fmt(r.gas_expected)}${r.gas_pass === false ? " (off)" : ""}` : "Not measured";
  const d = el("details", { class: `check ${r.pass ? "ok" : "bad"}`, "data-name": r.name },
    el("summary", {},
      el("span", { class: "check-mark", "aria-hidden": "true" }),
      el("span", { class: "check-name" }, caseName(r)),
      el("span", { class: "check-res num" }, word(r.result)),
      el("span", { class: "visually-hidden" }, r.pass ? ", pass" : ", fail")),
    el("dl", { class: "check-kv" },
      el("dt", {}, "Address"), el("dd", { class: "num" }, `0x${r.address.slice(-2)}`),
      el("dt", {}, "Input"), el("dd", { class: "num" }, `${fmt(r.input_bytes)} bytes`),
      el("dt", {}, "Expected"), el("dd", { class: "num" }, word(r.expected)),
      el("dt", {}, "Result"), el("dd", { class: `num ${r.pass ? "pass" : "fail"}` }, `${word(r.result)}${r.pass ? "" : " (fail)"}`),
      el("dt", {}, "Gas"), el("dd", { class: "num" }, gas)));
  if (openChecks.has(r.name)) d.open = true;
  d.addEventListener("toggle", () => (d.open ? openChecks.add(r.name) : openChecks.delete(r.name)));
  return d;
}

function renderChecks(s) {
  const c = s.conformance;
  if (!c) { $("conf-title").textContent = "No check results yet"; $("conf-meta").textContent = "The first run happens within 15 minutes of the board starting."; return; }
  const green = c.passed === c.total;
  const hist = s.conformanceHistory ?? [];
  const fullyGreen = hist.filter((h) => h.passed === h.total).length;
  $("conf-verdict").dataset.state = green ? "pass" : "fail";
  $("conf-title").textContent = green ? `All ${c.total} checks pass` : `${c.total - c.passed} of ${c.total} checks failing`;
  $("conf-meta").textContent = `${c.passed} of ${c.total} checks passed at block ${fmt(c.block)}, ${ago(Math.max(0, s.serverTime - c.checked_at))}. History: ${hist.length} runs, ${fullyGreen} fully green.`;
  const key = `${c.checked_at}:${c.passed}:${hist.length}`;
  if (key === confKey) return; // same run: keep the open checks and keyboard focus where they are
  confKey = key;
  $("conf-score").textContent = `${c.passed}/${c.total}`;
  $("conf-time").textContent = utc(c.checked_at);
  $("conf-block").textContent = `#${fmt(c.block)}`;
  $("conf-node").textContent = c.client ? c.client.split("/").slice(0, 2).join(" ") : "–";
  $("conf-fork").textContent = c.fork_time ? `${utc(c.fork_time).slice(0, 16)} UTC` : "–";
  const strip = el("span", { class: "runs", "aria-hidden": "true" }, ...hist.slice(-48).map((h) => {
    const cell = el("i", { class: h.passed === h.total ? "ok" : "bad" });
    cell.title = `${utc(h.t)} UTC, block ${fmt(h.block)}: ${h.passed} of ${h.total}`;
    return cell;
  }));
  $("conf-hist").replaceChildren(el("span", {}, `${fmt(hist.length)} runs, ${fmt(fullyGreen)} fully green`), strip);

  $("conf-grid").replaceChildren(...GROUPS.map(([label, addr, test]) => {
    const rs = c.results.filter(test);
    const ok = rs.filter((r) => r.pass).length;
    return el("div", { class: "checkgroup" },
      el("div", { class: "checkgroup-head" },
        el("h3", {}, label, " ", el("span", { class: "addr num" }, `at ${addr}`)),
        el("span", { class: `checkgroup-n num ${ok === rs.length ? "pass" : "fail"}` }, `${ok}/${rs.length}`)),
      el("div", { class: "checklist" }, ...rs.map(checkCell)));
  }));

  $("conf-body").replaceChildren(...c.results.map((r) => el("tr", {},
    el("td", {}, r.name),
    el("td", { class: "hex" }, short(r.address, 2, 2)),
    el("td", { class: "num" }, fmt(r.input_bytes)),
    el("td", { class: "num-l" }, word(r.expected)),
    el("td", { class: `num-l ${r.pass ? "pass" : "fail"}` }, `${word(r.result)}${r.pass ? "" : " (fail)"}`),
    el("td", { class: "num" }, r.precompile_gas !== undefined ? `${fmt(r.precompile_gas)} of ${fmt(r.gas_expected)}` : ""),
  )));

  const pre = Object.fromEntries((s.prefork?.results ?? []).map((r) => [r.address, r]));
  $("fork-body").replaceChildren(...c.results.filter((r) => r.expected === TRUE).map((r) => el("tr", {},
    el("td", {}, el("span", { class: `dot ${r.address.endsWith("71") ? "ml" : "slh"}` }), el("span", { class: "num" }, r.address.endsWith("71") ? "0x71" : "0x72"), r.address.endsWith("71") ? " ML-DSA-44" : " SLH-DSA"),
    el("td", { class: "num-l dim" }, pre[r.address] ? word(pre[r.address].result) : "–"),
    el("td", { class: `num-l ${r.pass ? "pass" : "fail"}` }, word(r.result)),
    el("td", { class: "num" }, fmt(r.precompile_gas)),
  )));
}

// ---------- status ----------
let lastStatus = null;   // { s, at } — at = local time the status arrived
function tickAge() {
  if (!lastStatus || lastStatus.s.secondsSinceBlock === null) return;
  const sec = Math.max(0, lastStatus.s.secondsSinceBlock + Math.floor((Date.now() - lastStatus.at) / 1000));
  const node = $("b-age");
  node.textContent = sec < 60 ? `${sec} s` : sec < 3600 ? `${Math.floor(sec / 60)} min` : `${Math.floor(sec / 3600)} h`;
  node.classList.toggle("warn", sec >= 30 && sec < 120);
  node.classList.toggle("fail", sec >= 120);
}

async function refresh() {
  let s;
  try { s = await getJson("/api/status"); }
  catch { $("b-head").textContent = "Offline"; feed("down", "Board offline, retrying"); return; }
  lastStatus = { s, at: Date.now() };
  feed("live", `Live, updated ${new Date().toISOString().slice(11, 19)} UTC`);

  setLive($("b-head"), fmt(s.head), true);
  $("b-chain").textContent = `Chain ${s.chainId ?? 714}`;
  if (s.headTime) $("b-chain").title = `Block time ${utc(s.headTime)} UTC`;
  if (s.secondsSinceBlock === null) $("b-age").textContent = "–"; else tickAge();
  const bun = $("b-bundler");
  bun.textContent = s.bundler ? "Up" : "Down";
  bun.className = `kpi-v ${s.bundler ? "pass" : "fail"}`;
  $("b-pending").textContent = `${fmt(s.pending ?? 0)} pending operation${s.pending === 1 ? "" : "s"}`;
  const alerts = $("b-alerts");
  alerts.textContent = String(s.alerts.length);
  alerts.className = `kpi-v num ${s.alerts.length ? "fail" : ""}`;
  $("b-alerts-sub").textContent = s.alerts.length ? "See below" : "Nothing open";
  $("alert-list").replaceChildren(...s.alerts.map((a) => el("p", { class: "alert", role: "alert" }, el("span", { class: "label" }, "Alert"), a.message)));

  const accBy = Object.fromEntries((s.accountsByScheme ?? []).map((a) => [a.scheme, a.n]));
  setLive($("b-accounts"), fmt(s.accounts), true);
  $("b-accounts-sub").textContent = `${fmt(accBy["ml-dsa-44"] ?? 0)} ML, ${fmt(accBy["slh-dsa-sha2-128s"] ?? 0)} SLH`;
  setLive($("b-ops24"), fmt(s.ops24h), true);
  $("b-ops24-sub").textContent = `${fmt(s.sponsoredOps)} of ${fmt(s.ops)} sponsored`;
  const n = s.opsByScheme.reduce((a, o) => a + o.n, 0), ok = s.opsByScheme.reduce((a, o) => a + o.ok, 0);
  $("b-success").textContent = n ? `${((ok / n) * 100).toFixed(1)}%` : "–";
  $("b-success").className = `kpi-v num ${n && ok === n ? "pass" : n ? "warn" : ""}`;
  $("b-success-sub").textContent = n ? `${fmt(ok)} of ${fmt(n)} succeeded` : "No operations yet";

  renderChecks(s);

  const by = Object.fromEntries(s.opsByScheme.map((o) => [o.scheme, o]));
  bars($("sig-bars"), [
    { label: "ECDSA", value: 65, cls: "ecdsa", note: "r, s, v" },
    { label: "ML-DSA-44", value: by["ml-dsa-44"]?.avgSigBytes ?? 3732, cls: "ml", note: "1,312 key + 2,420 sig" },
    { label: "SLH-DSA", value: by["slh-dsa-sha2-128s"]?.avgSigBytes ?? 7888, cls: "slh", note: "32 key + 7,856 sig" },
  ]);
  const opRows = ["ml-dsa-44", "slh-dsa-sha2-128s"].filter((k) => by[k]?.avgPackedBytes).map((k) => ({ label: schemeShort(k), value: by[k].avgPackedBytes, cls: schemeClass(k) }));
  if (opRows.length) bars($("op-bars"), opRows, { limit: true });
  else $("op-bars").replaceChildren(el("p", { class: "muted" }, "No operations yet."));

  const verifyGas = Object.fromEntries((s.conformance?.results ?? []).filter((r) => r.precompile_gas !== undefined).map((r) => [r.address.slice(-2), r.precompile_gas]));
  const maxGas = Math.max(1, ...s.opsByScheme.map((o) => o.avgGas));
  $("gas-body").replaceChildren(...(s.opsByScheme.length ? s.opsByScheme.map((o) => {
    const fill = el("span", { class: `fill ${schemeClass(o.scheme)}` });
    fill.style.width = `${(o.avgGas / maxGas) * 100}%`;
    const vg = verifyGas[o.scheme === "ml-dsa-44" ? "71" : "72"];
    return el("tr", {},
      el("td", {}, el("span", { class: `dot ${schemeClass(o.scheme)}` }), schemeLabel(o.scheme)),
      el("td", { class: "num" }, fmt(o.n)), el("td", { class: "num" }, fmt(o.ok)),
      el("td", { class: "num" }, o.n ? `${((o.ok / o.n) * 100).toFixed(1)}%` : "–"),
      el("td", { class: "num" }, vg !== undefined ? fmt(vg) : "–"),
      el("td", { class: "num strong" }, fmt(o.avgGas)),
      el("td", { class: "col-bar" }, el("span", { class: "minibar", "aria-hidden": "true" }, fill)));
  }) : [el("tr", {}, el("td", { colspan: "7", class: "muted" }, "No operations yet."))]));
}

async function drift() {
  const cfg = await getJson("/api/config");
  $("drift-body").replaceChildren(...Object.keys(cfg.precompiles).map((k) => {
    const same = cfg.bep736Draft[k].toLowerCase() === cfg.precompiles[k].toLowerCase();
    return el("tr", {},
      el("td", {}, el("span", { class: `dot ${schemeClass(k)}` }), schemeLabel(k)),
      el("td", { class: "hex nowrap" }, `0x${cfg.precompiles[k].slice(-2)}`),
      el("td", { class: "nowrap" }, el("span", { class: "hex" }, `0x${cfg.bep736Draft[k].slice(-3)}`), same ? "" : el("span", { class: "tag warn" }, "differs")));
  }));
}

// ---------- latest operations: trade-history style ----------
const OPS_SCALE = 9000;
function sizeBar(o) {
  const fill = el("span", { class: `fill ${schemeClass(o.scheme)}` });
  fill.style.width = `${Math.min(100, (o.packed_bytes / OPS_SCALE) * 100)}%`;
  const tick = el("span", { class: "tick" });
  tick.style.left = `${(LIMIT / OPS_SCALE) * 100}%`;
  return el("span", { class: "opsize" }, el("span", { class: "opbar", "aria-hidden": "true" }, fill, tick), el("span", { class: `num ${o.packed_bytes > LIMIT ? "over" : ""}` }, fmt(o.packed_bytes)));
}
let seen = null;
async function ops() {
  let rows;
  try { rows = await getJson("/api/ops?limit=25"); } catch { return; }
  const first = seen === null;
  const prev = seen ?? new Set();
  seen = new Set(rows.map((o) => o.user_op_hash));
  $("ops-body").replaceChildren(...(rows.length ? rows.map((o) => el("tr", { class: !first && !prev.has(o.user_op_hash) && !reduced() ? "fresh" : "" },
    el("td", { class: "num-l dim age", "data-t": String(o.block_time), title: `${utc(o.block_time)} UTC` }, sinceShort(o.block_time)),
    el("td", { class: "nowrap" }, el("span", { class: `dot ${schemeClass(o.scheme)}` }), schemeShort(o.scheme)),
    el("td", { class: "nowrap" }, o.created ? "Create account" : "Transfer"),
    el("td", { class: "num" }, fmt(o.signature_bytes)),
    el("td", {}, sizeBar(o)),
    el("td", { class: "num" }, fmt(o.actual_gas_used)),
    el("td", { class: "num" }, fmt(o.block)),
    el("td", {}, explorerLink(o.user_op_hash, short(o.user_op_hash, 6, 4))),
    el("td", {}, o.tx_hash ? explorerLink(o.tx_hash, short(o.tx_hash, 6, 4)) : "–"),
    el("td", { class: `nowrap ${o.success ? "pass" : "fail"}` }, o.success ? "Succeeded" : "Reverted"),
  )) : [el("tr", {}, el("td", { colspan: "10" }, "No operations yet. ", el("a", { href: "/try" }, "Send the first one")))]));
}

refresh(); drift().catch(() => {}); ops();
setInterval(refresh, 6000);
setInterval(ops, 6000);
setInterval(() => {
  tickAge();
  for (const n of document.querySelectorAll("#ops-body .age")) n.textContent = sinceShort(Number(n.dataset.t));
}, 1000);
