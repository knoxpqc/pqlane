import { getJson, rpc, fmt, short, el, explorerLink, schemeLabel, schemeClass } from "/js/common.js";

const $ = (id) => document.getElementById(id);
const result = $("result");
const config = getJson("/api/config").catch(() => ({ labels: {} }));
let labels = {};
const labelOf = (a) => Object.entries(labels).find(([k]) => k.toLowerCase() === a.toLowerCase())?.[1];
/** Link to an address, named when it's one of PQLane's own. */
const addrLink = (a) => { const name = labelOf(a); return name ? el("span", {}, explorerLink(a, name), " ", el("span", { class: "hex muted" }, short(a))) : explorerLink(a, a); };
const wei = (hex) => { const v = BigInt(hex); const whole = v / 10n ** 18n; const frac = (v % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, ""); return `${whole}${frac ? "." + frac : ""} tBNB`; };

function kv(pairs) {
  const dl = el("dl", { class: "kv" });
  for (const [k, v] of pairs) if (v !== undefined && v !== null) dl.append(el("dt", {}, k), el("dd", {}, v));
  return dl;
}
function show(title, ...nodes) {
  result.replaceChildren(el("h2", {}, title), el("div", { class: "panel" }, ...nodes));
}
function opRows(rows) {
  return rows.map((o) => el("tr", {},
    el("td", {}, explorerLink(o.user_op_hash)),
    el("td", {}, explorerLink(o.sender, short(o.sender))),
    el("td", {}, el("span", { class: `dot ${schemeClass(o.scheme)}` }), schemeLabel(o.scheme)),
    el("td", { class: "num" }, fmt(o.actual_gas_used)),
    el("td", { class: "num" }, fmt(o.block)),
  ));
}

async function lookup(q) {
  q = q.trim();
  labels = (await config).labels ?? {};
  if (!/^0x[0-9a-fA-F]{40}$|^0x[0-9a-fA-F]{64}$/.test(q)) {
    return show("Not a hash or address", el("p", {}, "Enter a 0x-prefixed 32-byte hash (66 characters) or a 20-byte address (42 characters)."));
  }
  result.replaceChildren(el("p", { class: "muted" }, "Looking it up…"));
  if (q.length === 42) {
    const [bal, code, ops, incoming] = await Promise.all([rpc("eth_getBalance", [q, "latest"]), rpc("eth_getCode", [q, "latest"]), getJson(`/api/ops?sender=${q}&limit=50`),
      getJson(`/api/incoming?address=${q}`).catch(() => ({ ops: [], faucet: [] }))]);
    const received = [
      ...incoming.faucet.map((f) => ({ from: el("span", {}, "PQLane faucet"), value: wei("0x" + BigInt(f.amount).toString(16)), ref: explorerLink(f.tx_hash) })),
      ...incoming.ops.map((o) => ({ from: explorerLink(o.sender, short(o.sender)), value: wei("0x" + BigInt(o.value).toString(16)), ref: explorerLink(o.user_op_hash) })),
    ];
    const inTable = el("div", { class: "table-scroll" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "From"), el("th", {}, "Amount"), el("th", {}, "Transaction or operation"))),
      el("tbody", {}, ...received.map((r) => el("tr", {}, el("td", {}, r.from), el("td", {}, r.value), el("td", {}, r.ref))))));
    const table = el("div", { class: "table-scroll" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Operation"), el("th", {}, "Account"), el("th", {}, "Scheme"), el("th", { class: "num" }, "Gas"), el("th", { class: "num" }, "Block"))),
      el("tbody", {}, ...opRows(ops))));
    return show(labelOf(q) ?? "Address",
      kv([["Address", el("span", { class: "hex" }, q)], ["Balance", wei(bal)],
        ["Type", labelOf(q) ?? (code && code !== "0x" ? (ops.length ? `PQ account (${schemeLabel(ops[0].scheme)})` : "Contract") : "No code (externally owned or not deployed yet)")],
        ["Operations", fmt(ops.length)]]),
      el("h3", {}, "Operations from this address"),
      ops.length ? table : el("p", { class: "muted" }, "None."),
      el("h3", {}, "Received through PQLane"),
      received.length ? inTable : el("p", { class: "muted" }, "Nothing from the faucet or from PQ account transfers."));
  }
  // A just-sent operation takes a few seconds to be indexed: keep checking for up to 20 s.
  let op, tx, receipt;
  for (let tries = 0; ; tries++) {
    op = await getJson(`/api/op?hash=${q}`).catch(() => null);
    const txHash = op ? op.tx_hash : q;
    [tx, receipt] = await Promise.all([rpc("eth_getTransactionByHash", [txHash]), rpc("eth_getTransactionReceipt", [txHash])]);
    if (op || tx || tries >= 13) break;
    if (tries === 0) result.replaceChildren(el("p", { class: "muted" }, "Looking it up… a new operation takes a few seconds to appear here."));
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!op && !tx) return show("Nothing found", el("p", {}, "No operation or transaction with that hash on PQLane. Check the hash; if you sent it in the last minute, try again shortly."));
  const nodes = [];
  if (op) {
    nodes.push(el("h3", {}, "UserOperation"), kv([
      ["Operation hash", el("span", { class: "hex" }, op.user_op_hash)],
      ["Result", op.success ? el("span", { class: "pass" }, "Succeeded") : el("span", { class: "fail" }, "Reverted")],
      ["Account", explorerLink(op.sender, op.sender)],
      ["Scheme", schemeLabel(op.scheme)],
      ["Kind", op.created ? "Create account" : "Transfer"],
      ["Signature field", `${fmt(op.signature_bytes)} bytes`],
      ["Whole operation", `${fmt(op.packed_bytes)} bytes`],
      ["Gas used", fmt(op.actual_gas_used)],
      ["Paid by", op.sponsored ? "PQLane paymaster" : "The account"],
      ["Block", `${fmt(op.block)} at ${new Date(op.block_time * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`],
    ]));
  }
  if (tx) {
    nodes.push(el("h3", {}, "Transaction"), kv([
      ["Transaction hash", el("span", { class: "hex" }, tx.hash)],
      ["Status", receipt ? (receipt.status === "0x1" ? el("span", { class: "pass" }, "Succeeded") : el("span", { class: "fail" }, "Failed")) : "Pending"],
      ["From", addrLink(tx.from)],
      ["To", tx.to ? addrLink(tx.to) : "Contract creation"],
      ["Value", wei(tx.value)],
      ["Calldata", `${fmt((tx.input.length - 2) / 2)} bytes`],
      ["Gas used", receipt ? fmt(BigInt(receipt.gasUsed)) : null],
      ["Block", receipt ? fmt(BigInt(receipt.blockNumber)) : null],
    ]));
  }
  show(op ? "Operation" : "Transaction", ...nodes);
}

$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("q").value;
  history.replaceState(null, "", `/explorer?q=${encodeURIComponent(q.trim())}`);
  lookup(q).catch((err) => show("Lookup failed", el("p", { class: "error-text" }, err.message)));
});

const q = new URLSearchParams(location.search).get("q");
if (q) { $("q").value = q; lookup(q).catch((err) => show("Lookup failed", el("p", { class: "error-text" }, err.message))); }
else getJson("/api/ops?limit=20").then((rows) => {
  $("latest").replaceChildren(...(rows.length ? opRows(rows) : [el("tr", {}, el("td", { colspan: "5", class: "muted" }, "No operations yet."))]));
});
