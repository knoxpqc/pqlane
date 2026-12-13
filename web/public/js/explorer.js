import { getJson, rpc, fmt, short, ago, el, explorerLink, schemeLabel, schemeClass } from "/js/common.js";

const $ = (id) => document.getElementById(id);
const result = $("result");
const config = getJson("/api/config").catch(() => ({ labels: {} }));
let labels = {};
const LIMIT = 8192;
const SCALE = 10000;
// keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)"), emitted once per operation in a bundle
const USER_OP_EVENT = "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f";
const labelOf = (a) => Object.entries(labels).find(([k]) => k.toLowerCase() === a.toLowerCase())?.[1];
/** Link to an address, named when it's one of PQLane's own. */
const addrLink = (a) => { const name = labelOf(a); return name ? el("span", {}, explorerLink(a, name), " ", el("span", { class: "hex muted" }, short(a))) : explorerLink(a, a); };
const wei = (hex) => { const v = BigInt(hex); const whole = v / 10n ** 18n; const frac = (v % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, ""); return `${whole}${frac ? "." + frac : ""} tBNB`; };
const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19);
const schemeShort = (s) => ({ "ml-dsa-44": "ML-DSA-44", "slh-dsa-sha2-128s": "SLH-DSA" })[s] ?? schemeLabel(s);
const sinceShort = (t) => { const s = Math.max(0, Math.floor(Date.now() / 1000 - t)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 86400)}d`; };

// ---------- building blocks ----------
function kv(pairs) {
  const dl = el("dl", { class: "kv" });
  for (const [k, v] of pairs) if (v !== undefined && v !== null) dl.append(el("dt", {}, k), el("dd", {}, v));
  return dl;
}
function copyBtn(text, what) {
  const b = el("button", { type: "button", class: "copy-mini", "aria-label": `Copy ${what}` }, "Copy");
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch { b.textContent = "Select it"; }
    setTimeout(() => (b.textContent = "Copy"), 1500);
  });
  return b;
}
const hashLine = (label, h) => el("div", { class: "hashline" }, el("span", {}, label), el("span", { class: "hex" }, h), copyBtn(h, label.toLowerCase()));
const badge = (cls, ...kids) => el("span", { class: `badge ${cls}` }, ...kids);
const kpi = (label, value, sub) => el("div", {}, el("span", { class: "label" }, label), el("b", {}, ...[].concat(value)), sub ? el("span", { class: "sub" }, sub) : "");

/** The result sheet: a heading, then panels. */
function sheet(...nodes) {
  result.replaceChildren(el("div", { class: "panel sheet result-area" }, ...nodes));
}
/** Empty, waiting, not-found and error states. kind: wait | none | bad | error */
function state(kind, title, text, extra = []) {
  result.replaceChildren(el("div", { class: "panel result-area" },
    el("div", { class: "state", "data-kind": kind, ...(kind === "error" ? { role: "alert" } : {}) },
      el("span", { class: "state-mark", "aria-hidden": "true" }),
      el("div", {}, el("h2", {}, title), ...[].concat(text).map((t) => (t instanceof Node ? t : el("p", {}, t))), ...extra))));
}
const backLink = () => el("div", { class: "actions" }, el("a", { class: "btn secondary small", href: "/explorer" }, "Latest operations"), el("a", { class: "btn secondary small", href: "/board" }, "Board"));

function sizeBars(rows) {
  const box = el("div", { class: "sizebars" });
  const axis = el("div", { class: "axis", "aria-hidden": "true" });
  for (const v of [0, 2000, 4000, 6000, 8000, 10000]) {
    const t = el("span", { class: "axis-t" }, v ? `${v / 1000}k` : "0");
    t.style.left = `${(v / SCALE) * 100}%`;
    axis.append(t);
  }
  box.append(...rows.map(({ label, value, cls, limit }) => {
    const track = el("div", { class: "track", role: "img", "aria-label": `${label}: ${fmt(value)} bytes${limit ? `, ${value > LIMIT ? `${fmt(value - LIMIT)} over` : `${fmt(LIMIT - value)} under`} the 8,192-byte limit` : ""}` });
    const fill = el("div", { class: `fill ${cls}` });
    fill.style.width = `${Math.max(0.35, Math.min(100, (value / SCALE) * 100))}%`;
    track.append(fill);
    if (limit) { const l = el("div", { class: "limit" }); l.style.left = `${(LIMIT / SCALE) * 100}%`; track.append(l); }
    const delta = limit ? el("span", { class: `delta ${value > LIMIT ? "over" : ""}` }, value > LIMIT ? `+${fmt(value - LIMIT)} over 8,192` : `${fmt(LIMIT - value)} under 8,192`) : "";
    return el("div", { class: "sizebar" }, el("span", { class: "sb-label" }, el("span", { class: `dot ${cls}` }), label), track,
      el("span", { class: "sb-value num" }, el("span", {}, fmt(value), el("small", {}, " B")), delta));
  }), axis);
  return box;
}

// ---------- latest operations ----------
function sizeCell(o) {
  const fill = el("span", { class: `fill ${schemeClass(o.scheme)}` });
  fill.style.width = `${Math.min(100, (o.packed_bytes / 9000) * 100)}%`;
  const tick = el("span", { class: "tick" });
  tick.style.left = `${(LIMIT / 9000) * 100}%`;
  return el("span", { class: "opsize" }, el("span", { class: "opbar", "aria-hidden": "true" }, fill, tick), el("span", { class: "num" }, fmt(o.packed_bytes)));
}
function opRows(rows, fresh = new Set()) {
  return rows.map((o) => el("tr", { class: fresh.has(o.user_op_hash) ? "fresh" : "" },
    el("td", { class: "num-l dim age", "data-t": String(o.block_time), title: `${utc(o.block_time)} UTC` }, sinceShort(o.block_time)),
    el("td", {}, el("span", { class: `dot ${schemeClass(o.scheme)}` }), schemeShort(o.scheme)),
    el("td", {}, o.created ? "Create account" : "Transfer"),
    el("td", {}, explorerLink(o.sender, short(o.sender))),
    el("td", {}, sizeCell(o)),
    el("td", { class: "num" }, fmt(o.actual_gas_used)),
    el("td", { class: "num" }, fmt(o.block)),
    el("td", {}, explorerLink(o.user_op_hash, short(o.user_op_hash, 6, 4))),
    el("td", { class: o.success ? "pass" : "fail" }, o.success ? "Succeeded" : "Reverted"),
  ));
}
function opsTable(rows) {
  return el("div", { class: "table-scroll" }, el("table", { class: "t-dense t-ops" },
    el("thead", {}, el("tr", {}, ...["Age", "Scheme", "Type", "Account", "Operation bytes (line at 8,192)"].map((h) => el("th", {}, h)),
      el("th", { class: "num" }, "Gas"), el("th", { class: "num" }, "Block"), el("th", {}, "Operation"), el("th", {}, "Result"))),
    el("tbody", {}, ...opRows(rows))));
}

// ---------- lookups ----------
async function showAddress(q) {
  const [bal, code, ops, incoming] = await Promise.all([rpc("eth_getBalance", [q, "latest"]), rpc("eth_getCode", [q, "latest"]), getJson(`/api/ops?sender=${q}&limit=50`),
    getJson(`/api/incoming?address=${q}`).catch(() => ({ ops: [], faucet: [] }))]);
  const received = [
    ...incoming.faucet.map((f) => ({ from: el("span", {}, "PQLane faucet"), value: wei("0x" + BigInt(f.amount).toString(16)), ref: explorerLink(f.tx_hash) })),
    ...incoming.ops.map((o) => ({ from: explorerLink(o.sender, short(o.sender)), value: wei("0x" + BigInt(o.value).toString(16)), ref: explorerLink(o.user_op_hash) })),
  ];
  const inTable = el("div", { class: "table-scroll" }, el("table", { class: "t-dense" },
    el("thead", {}, el("tr", {}, el("th", {}, "From"), el("th", { class: "num" }, "Amount"), el("th", {}, "Transaction or operation"))),
    el("tbody", {}, ...received.map((r) => el("tr", {}, el("td", {}, r.from), el("td", { class: "num" }, r.value), el("td", {}, r.ref))))));
  const isPq = code && code !== "0x" && ops.length;
  const type = labelOf(q) ?? (code && code !== "0x" ? (ops.length ? `PQ account (${schemeLabel(ops[0].scheme)})` : "Contract") : "No code (externally owned or not deployed yet)");
  const ok = ops.filter((o) => o.success).length;
  sheet(
    el("div", { class: "sheet-head" }, el("div", { class: "sheet-title" },
      el("div", { class: "sheet-tags" }, isPq ? badge("", el("span", { class: `dot ${schemeClass(ops[0].scheme)}` }), schemeLabel(ops[0].scheme)) : badge("", code && code !== "0x" ? "Contract" : "No code")),
      el("h2", {}, labelOf(q) ?? (isPq ? "PQ account" : "Address")),
      hashLine("Address", q))),
    el("div", { class: "sheet-kpis" },
      kpi("Balance", wei(bal)),
      kpi("Operations", fmt(ops.length), ops.length ? `${fmt(ok)} succeeded` : "None sent"),
      kpi("Received through PQLane", fmt(received.length), "faucet and transfers"),
      kpi("Last operation", ops.length ? `#${fmt(ops[0].block)}` : "–", ops.length ? `${ago(Math.max(0, Math.floor(Date.now() / 1000 - ops[0].block_time)))}` : ""),
      kpi("Code", code && code !== "0x" ? `${fmt((code.length - 2) / 2)}` : "0", "bytes deployed"),
      kpi("Sponsored", fmt(ops.filter((o) => o.sponsored).length), "by the paymaster")),
    el("div", { class: "sheet-block" }, kv([["Address", el("span", { class: "hex" }, q)], ["Balance", wei(bal)], ["Type", type], ["Operations", fmt(ops.length)]])),
    el("div", { class: "sheet-block" }, el("h3", {}, "Operations from this address"), ops.length ? opsTable(ops) : el("p", { class: "muted" }, "None.")),
    el("div", { class: "sheet-block" }, el("h3", {}, "Received through PQLane"), received.length ? inTable : el("p", { class: "muted" }, "Nothing from the faucet or from PQ account transfers.")));
}

async function showHash(q) {
  // A just-sent operation takes a few seconds to be indexed: keep checking for up to 20 s.
  let op, tx, receipt;
  for (let tries = 0; ; tries++) {
    op = await getJson(`/api/op?hash=${q}`).catch(() => null);
    const txHash = op ? op.tx_hash : q;
    [tx, receipt] = await Promise.all([rpc("eth_getTransactionByHash", [txHash]), rpc("eth_getTransactionReceipt", [txHash])]);
    if (op || tx || tries >= 13) break;
    if (tries === 0) state("wait", "Looking it up…", ["A new operation takes a few seconds to appear here. Checking again for up to 20 seconds."], [el("span", { class: "echo" }, q)]);
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!op && !tx) return state("none", "Nothing found", ["No operation or transaction with that hash on PQLane. Check the hash; if you sent it in the last minute, try again shortly."], [el("span", { class: "echo" }, q), backLink()]);

  let blockTime = op?.block_time;
  if (!blockTime && receipt) blockTime = Number((await rpc("eth_getBlockByNumber", [receipt.blockNumber, false]).catch(() => null))?.timestamp ?? 0) || null;
  const inBundle = receipt ? receipt.logs.filter((l) => l.topics[0] === USER_OP_EVENT).length : null;
  const txStatus = receipt ? (receipt.status === "0x1" ? badge("pass", "Succeeded") : badge("fail", "Failed")) : badge("pend", "Pending");
  const calldata = tx ? (tx.input.length - 2) / 2 : null;
  const blockNo = op ? op.block : receipt ? Number(BigInt(receipt.blockNumber)) : null;

  const nodes = [];
  if (op) {
    const sc = schemeClass(op.scheme);
    const over = op.packed_bytes - LIMIT;
    nodes.push(
      el("div", { class: "sheet-head" }, el("div", { class: "sheet-title" },
        el("div", { class: "sheet-tags" },
          op.success ? badge("pass", "Succeeded") : badge("fail", "Reverted"),
          badge("", el("span", { class: `dot ${sc}` }), schemeLabel(op.scheme)),
          badge("", op.created ? "Create account" : "Transfer"),
          badge("", op.sponsored ? "Sponsored" : "Self-paid")),
        el("h2", {}, "Operation"),
        hashLine("Operation", op.user_op_hash))),
      el("div", { class: "sheet-kpis" },
        kpi("Gas used", fmt(op.actual_gas_used), "whole operation"),
        kpi("Signature field", [fmt(op.signature_bytes), el("small", {}, " B")], "public key + signature"),
        kpi("Whole operation", [fmt(op.packed_bytes), el("small", {}, " B")], over > 0 ? `${fmt(over)} B over 8,192` : `${fmt(-over)} B under 8,192`),
        kpi("Block", `#${fmt(op.block)}`, inBundle ? `${inBundle} operation${inBundle === 1 ? "" : "s"} in the bundle` : ""),
        kpi("Time (UTC)", utc(op.block_time).slice(11), `${utc(op.block_time).slice(0, 10)}, ${ago(Math.max(0, Math.floor(Date.now() / 1000 - op.block_time)))}`),
        kpi("Paid by", op.sponsored ? "Paymaster" : "Account", op.sponsored ? "PQLane paymaster" : "from its balance")),
      el("div", { class: "sheet-size" }, sizeBars([
        { label: "Signature", value: op.signature_bytes, cls: sc },
        { label: "Operation", value: op.packed_bytes, cls: sc, limit: true },
      ])));
  } else {
    nodes.push(
      el("div", { class: "sheet-head" }, el("div", { class: "sheet-title" },
        el("div", { class: "sheet-tags" }, txStatus, inBundle ? badge("", "Bundle") : ""),
        el("h2", {}, "Transaction"),
        hashLine("Transaction", tx.hash))),
      el("div", { class: "sheet-kpis" },
        kpi("Status", receipt ? (receipt.status === "0x1" ? "Succeeded" : "Failed") : "Pending"),
        kpi("Gas used", receipt ? fmt(BigInt(receipt.gasUsed)) : "–"),
        kpi("Calldata", [fmt(calldata), el("small", {}, " B")]),
        kpi("Block", blockNo !== null ? `#${fmt(blockNo)}` : "–"),
        kpi("Time (UTC)", blockTime ? utc(blockTime).slice(11) : "–", blockTime ? utc(blockTime).slice(0, 10) : ""),
        kpi("Operations inside", inBundle !== null ? fmt(inBundle) : "–", "UserOperationEvent logs")));
  }

  const cols = [];
  if (op) {
    cols.push(el("section", {}, el("h3", {}, "UserOperation"), kv([
      ["Operation hash", el("span", { class: "hex" }, op.user_op_hash)],
      ["Result", op.success ? el("span", { class: "pass" }, "Succeeded") : el("span", { class: "fail" }, "Reverted")],
      ["Account", explorerLink(op.sender, op.sender)],
      ["Scheme", el("span", {}, el("span", { class: `dot ${schemeClass(op.scheme)}` }), schemeLabel(op.scheme))],
      ["Kind", op.created ? "Create account" : "Transfer"],
      ["Signature field", `${fmt(op.signature_bytes)} bytes`],
      ["Whole operation", `${fmt(op.packed_bytes)} bytes`],
      ["Gas used", fmt(op.actual_gas_used)],
      ["Paid by", op.sponsored ? "PQLane paymaster" : "The account"],
      ["Block", `${fmt(op.block)} at ${utc(op.block_time)} UTC`],
    ])));
  }
  if (tx) {
    cols.push(el("section", {}, el("h3", {}, op ? "Bundle transaction" : "Details"), kv([
      ["Transaction hash", el("span", { class: "hex" }, tx.hash)],
      ["Status", receipt ? (receipt.status === "0x1" ? el("span", { class: "pass" }, "Succeeded") : el("span", { class: "fail" }, "Failed")) : "Pending"],
      ["From", addrLink(tx.from)],
      ["To", tx.to ? addrLink(tx.to) : "Contract creation"],
      ["Value", wei(tx.value)],
      ["Calldata", `${fmt(calldata)} bytes`],
      ["Gas used", receipt ? fmt(BigInt(receipt.gasUsed)) : null],
      ["Operations in bundle", inBundle ? fmt(inBundle) : null],
      ["Block", receipt ? `${fmt(BigInt(receipt.blockNumber))}${blockTime ? ` at ${utc(blockTime)} UTC` : ""}` : null],
    ])));
  } else if (op) {
    cols.push(el("section", {}, el("h3", {}, "Bundle transaction"), el("p", { class: "muted small" }, "The node didn't return the bundle transaction for this operation.")));
  }
  nodes.push(el("div", { class: "sheet-cols" }, ...cols));
  sheet(...nodes);
}

async function lookup(q) {
  q = q.trim();
  labels = (await config).labels ?? {};
  if (!/^0x[0-9a-fA-F]{40}$|^0x[0-9a-fA-F]{64}$/.test(q)) {
    return state("bad", "Not a hash or address", ["Enter a 0x-prefixed 32-byte hash (66 characters) or a 20-byte address (42 characters)."],
      [el("span", { class: "echo" }, q ? `${q.length > 90 ? q.slice(0, 90) + "…" : q}  (${q.length} characters)` : "(empty)"), backLink()]);
  }
  state("wait", "Looking it up…", [], [el("span", { class: "echo" }, q)]);
  return q.length === 42 ? showAddress(q) : showHash(q);
}
const fail = (err) => state("error", "Lookup failed", [el("p", { class: "error-text" }, err.message)], [backLink()]);

// ---------- command bar ----------
const input = $("q");
function hint() {
  const v = input.value.trim();
  const kind = $("q-kind");
  delete kind.dataset.kind;
  if (!v) kind.textContent = "66 characters for a hash, 42 for an address.";
  else if (/^0x[0-9a-fA-F]{64}$/.test(v)) { kind.textContent = "32-byte hash: operation or transaction"; kind.dataset.kind = "ok"; }
  else if (/^0x[0-9a-fA-F]{40}$/.test(v)) { kind.textContent = "20-byte address"; kind.dataset.kind = "ok"; }
  else if (!/^0x[0-9a-fA-F]*$/.test(v)) { kind.textContent = "Starts with 0x, then hex digits only"; kind.dataset.kind = "bad"; }
  else { kind.textContent = `${v.length} characters: a hash has 66, an address 42`; kind.dataset.kind = "bad"; }
}
input.addEventListener("input", hint);
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") && !document.activeElement?.isContentEditable) {
    e.preventDefault(); input.focus(); input.select();
  }
});
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = input.value;
  history.replaceState(null, "", `/explorer?q=${encodeURIComponent(q.trim())}`);
  stopLatest();
  lookup(q).catch(fail);
});

let latestTimer = null, seen = null;
const stopLatest = () => { clearInterval(latestTimer); latestTimer = null; };
async function latest() {
  const body = $("latest");
  if (!body) return stopLatest();
  let rows;
  try { rows = await getJson("/api/ops?limit=20"); }
  catch { if (seen === null) body.replaceChildren(el("tr", {}, el("td", { colspan: "9", class: "muted" }, "Operations can't be loaded right now."))); return; }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fresh = new Set(seen === null || reduced ? [] : rows.map((o) => o.user_op_hash).filter((h) => !seen.has(h)));
  seen = new Set(rows.map((o) => o.user_op_hash));
  body.replaceChildren(...(rows.length ? opRows(rows, fresh) : [el("tr", {}, el("td", { colspan: "9", class: "muted" }, "No operations yet. ", el("a", { href: "/try" }, "Send the first one")))]));
  if (rows.length && !$("q-example").childNodes.length) {
    const b = el("button", { type: "button" }, `try the latest: ${short(rows[0].user_op_hash, 6, 4)}`);
    b.addEventListener("click", () => { input.value = rows[0].user_op_hash; hint(); $("search").requestSubmit(); });
    $("q-example").replaceChildren(b);
  }
}

const q = new URLSearchParams(location.search).get("q");
if (q) { input.value = q; hint(); lookup(q).catch(fail); }
else {
  latest();
  latestTimer = setInterval(() => { if (document.visibilityState === "visible") latest(); }, 10_000);
  setInterval(() => { for (const n of document.querySelectorAll("#latest .age")) n.textContent = sinceShort(Number(n.dataset.t)); }, 1000);
}
