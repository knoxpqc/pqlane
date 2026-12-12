import { getJson, fmt, short, ago, el, explorerLink, schemeLabel, schemeClass } from "/js/common.js";

const $ = (id) => document.getElementById(id);
const TRUE = "0x" + "0".repeat(63) + "1";
const word = (r) => (r === TRUE ? "true" : r === "0x" + "0".repeat(64) ? "false" : r === "0x" ? "empty" : r ?? "error");
const LIMIT = 8192;

function bars(container, rows, max, limit) {
  container.replaceChildren(...rows.map(({ label, value, cls }) => {
    const track = el("div", { class: "track", role: "img", "aria-label": `${label}: ${fmt(value)} bytes` });
    const fill = el("div", { class: `fill ${cls}` });
    fill.style.width = `${Math.max(0.4, (value / max) * 100)}%`;
    track.append(fill);
    if (limit) { const l = el("div", { class: "limit" }); l.style.left = `${(limit / max) * 100}%`; track.append(l); }
    return el("div", { class: "sizebar" }, el("span", { class: "label" }, label), track, el("span", { class: "value" }, fmt(value)));
  }));
}

async function refresh() {
  let s;
  try { s = await getJson("/api/status"); } catch { $("b-head").textContent = "Offline"; return; }
  $("b-head").textContent = fmt(s.head);
  $("b-age").textContent = s.secondsSinceBlock === null ? "–" : ago(Math.max(0, s.secondsSinceBlock));
  $("b-bundler").textContent = s.bundler ? "Up" : "Down";
  $("b-alerts").textContent = String(s.alerts.length);
  $("alert-list").replaceChildren(...s.alerts.map((a) => el("p", { class: "error-text", role: "alert" }, a.message)));

  const c = s.conformance;
  if (c) {
    $("conf-meta").textContent = `${c.passed} of ${c.total} checks passed at block ${fmt(c.block)}, ${ago(Math.max(0, s.serverTime - c.checked_at))}. History: ${s.conformanceHistory.length} runs, ${s.conformanceHistory.filter((h) => h.passed === h.total).length} fully green.${c.client ? ` Node ${c.client.split("/").slice(0, 2).join(" ")}` : ""}${c.fork_time ? `, PtolemyPQ active since ${new Date(c.fork_time * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC.` : c.client ? "." : ""}`;
    $("conf-body").replaceChildren(...c.results.map((r) => el("tr", {},
      el("td", {}, r.name),
      el("td", { class: "hex" }, short(r.address, 2, 2)),
      el("td", { class: "num" }, fmt(r.input_bytes)),
      el("td", {}, word(r.expected)),
      el("td", { class: r.pass ? "pass" : "fail" }, `${word(r.result)}${r.pass ? "" : " (fail)"}`),
      el("td", { class: "num" }, r.precompile_gas !== undefined ? `${fmt(r.precompile_gas)} of ${fmt(r.gas_expected)}` : ""),
    )));
    const groups = [
      ["ML-DSA-44 at 0x71", (r) => r.name.startsWith("ml-dsa")],
      ["SLH-DSA at 0x72", (r) => r.name.startsWith("slh-dsa")],
      ["Cross-wired inputs", (r) => r.name.startsWith("cross")],
    ];
    $("conf-grid").replaceChildren(...groups.map(([label, test]) => {
      const rs = c.results.filter(test);
      return el("div", { class: "checkgroup" },
        el("div", { class: "checkgroup-label" }, el("strong", {}, label), ` ${rs.filter((r) => r.pass).length} of ${rs.length} pass`),
        el("ul", { class: "checkcells" }, ...rs.map((r) => el("li", { class: r.pass ? "ok" : "bad", title: `${r.name}: ${word(r.result)}${r.pass ? "" : " (fail)"}` },
          el("span", { class: "visually-hidden" }, `${r.name}: ${r.pass ? "pass" : "fail"}`)))));
    }));
    const pre = Object.fromEntries((s.prefork?.results ?? []).map((r) => [r.address, r]));
    $("fork-body").replaceChildren(...c.results.filter((r) => r.expected === TRUE).map((r) => el("tr", {},
      el("td", {}, `${r.address.endsWith("71") ? "0x71 ML-DSA-44" : "0x72 SLH-DSA"}`),
      el("td", {}, pre[r.address] ? word(pre[r.address].result) : "–"),
      el("td", { class: r.pass ? "pass" : "fail" }, word(r.result)),
      el("td", { class: "num" }, fmt(r.precompile_gas)),
    )));
  }

  const by = Object.fromEntries(s.opsByScheme.map((o) => [o.scheme, o]));
  bars($("sig-bars"), [
    { label: "ECDSA", value: 65, cls: "ecdsa" },
    { label: "ML-DSA-44", value: by["ml-dsa-44"]?.avgSigBytes ?? 3732, cls: "ml" },
    { label: "SLH-DSA", value: by["slh-dsa-sha2-128s"]?.avgSigBytes ?? 7888, cls: "slh" },
  ], 8000);
  const opRows = ["ml-dsa-44", "slh-dsa-sha2-128s"].filter((k) => by[k]?.avgPackedBytes).map((k) => ({ label: k === "ml-dsa-44" ? "ML-DSA-44" : "SLH-DSA", value: by[k].avgPackedBytes, cls: schemeClass(k) }));
  if (opRows.length) bars($("op-bars"), opRows, 10000, LIMIT);
  else $("op-bars").replaceChildren(el("p", { class: "muted" }, "No operations yet."));

  $("gas-body").replaceChildren(...(s.opsByScheme.length ? s.opsByScheme.map((o) => el("tr", {},
    el("td", {}, el("span", { class: `dot ${schemeClass(o.scheme)}` }), schemeLabel(o.scheme)),
    el("td", { class: "num" }, fmt(o.n)), el("td", { class: "num" }, fmt(o.ok)), el("td", { class: "num" }, fmt(o.avgGas)),
  )) : [el("tr", {}, el("td", { colspan: "4", class: "muted" }, "No operations yet."))]));
}

async function drift() {
  const cfg = await getJson("/api/config");
  $("drift-body").replaceChildren(...Object.keys(cfg.precompiles).map((k) => el("tr", {},
    el("td", {}, schemeLabel(k)),
    el("td", { class: "hex nowrap" }, `0x${cfg.precompiles[k].slice(-2)}`),
    el("td", { class: "nowrap" }, el("span", { class: "hex" }, `0x${cfg.bep736Draft[k].slice(-3)}`), cfg.bep736Draft[k].toLowerCase() === cfg.precompiles[k].toLowerCase() ? "" : " (differs)"),
  )));
}

const SCALE = 9000; // bytes across the full bar
function sizeBar(o) {
  const fill = el("span", { class: `fill ${schemeClass(o.scheme)}` });
  fill.style.width = `${Math.min(100, (o.packed_bytes / SCALE) * 100)}%`;
  const tick = el("span", { class: "tick" });
  tick.style.left = `${(LIMIT / SCALE) * 100}%`;
  return el("span", { class: "opsize" }, el("span", { class: "opbar", "aria-hidden": "true" }, fill, tick), el("span", { class: "num" }, fmt(o.packed_bytes)));
}

async function ops() {
  const rows = await getJson("/api/ops?limit=25");
  $("ops-body").replaceChildren(...(rows.length ? rows.map((o) => el("tr", {},
    el("td", {}, explorerLink(o.user_op_hash)),
    el("td", {}, el("span", { class: `dot ${schemeClass(o.scheme)}` }), schemeLabel(o.scheme)),
    el("td", {}, o.created ? "Create account" : "Transfer"),
    el("td", { class: "num" }, fmt(o.signature_bytes)),
    el("td", {}, sizeBar(o)),
    el("td", { class: "num" }, fmt(o.actual_gas_used)),
    el("td", { class: "num" }, fmt(o.block)),
  )) : [el("tr", {}, el("td", { colspan: "7" }, "No operations yet. ", el("a", { href: "/try" }, "Send the first one")))]));
}

refresh(); drift(); ops();
setInterval(refresh, 6000);
setInterval(ops, 6000);
