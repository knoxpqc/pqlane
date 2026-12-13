import { getJson, rpc, fmt, short, ago, el, explorerLink, schemeLabel, schemeClass, t, link } from "/js/common.js";

const $ = (id) => document.getElementById(id);
const result = $("result");
const config = getJson("/api/config").catch(() => ({ labels: {} }));
let labels = {};
const LIMIT = 8192;
const SCALE = 10000;
// keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)"), emitted once per operation in a bundle
const USER_OP_EVENT = "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f";
// Chinese display names for the labels /api/config returns (unknown labels show as sent).
const LABEL_ZH = { "EntryPoint v0.8": "EntryPoint v0.8 入口合约", "PQLane account factory": "PQLane 账户工厂合约", "PQLane paymaster": "PQLane Paymaster", "PQLane faucet": "PQLane 水龙头", "PQLane bundler": "PQLane 打包器" };
const labelOf = (a) => { const name = Object.entries(labels).find(([k]) => k.toLowerCase() === a.toLowerCase())?.[1]; return name === undefined ? name : t(name, LABEL_ZH[name] ?? name); };
/** Link to an address, named when it's one of PQLane's own. */
const addrLink = (a) => { const name = labelOf(a); return name ? el("span", {}, explorerLink(a, name), " ", el("span", { class: "hex muted" }, short(a))) : explorerLink(a, a); };
const wei = (hex) => { const v = BigInt(hex); const whole = v / 10n ** 18n; const frac = (v % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, ""); return `${whole}${frac ? "." + frac : ""} tBNB`; };
const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19);
const schemeShort = (s) => ({ "ml-dsa-44": "ML-DSA-44", "slh-dsa-sha2-128s": "SLH-DSA" })[s] ?? schemeLabel(s);
const sinceShort = (at) => { const s = Math.max(0, Math.floor(Date.now() / 1000 - at)); return s < 60 ? t(`${s}s`, `${s} 秒`) : s < 3600 ? t(`${Math.floor(s / 60)}m`, `${Math.floor(s / 60)} 分钟`) : s < 86400 ? t(`${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`, `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`) : t(`${Math.floor(s / 86400)}d`, `${Math.floor(s / 86400)} 天`); };

// ---------- building blocks ----------
function kv(pairs) {
  const dl = el("dl", { class: "kv" });
  for (const [k, v] of pairs) if (v !== undefined && v !== null) dl.append(el("dt", {}, k), el("dd", {}, v));
  return dl;
}
function copyBtn(text, what) {
  const b = el("button", { type: "button", class: "copy-mini", "aria-label": t(`Copy ${what}`, `复制${what}`) }, t("Copy", "复制"));
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = t("Copied", "已复制"); } catch { b.textContent = t("Select it", "请手动选中"); }
    setTimeout(() => (b.textContent = t("Copy", "复制")), 1500);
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
const backLink = () => el("div", { class: "actions" }, el("a", { class: "btn secondary small", href: link("/explorer") }, t("Latest operations", "最新操作")), el("a", { class: "btn secondary small", href: link("/board") }, t("Board", "看板")));

function sizeBars(rows) {
  const box = el("div", { class: "sizebars" });
  const axis = el("div", { class: "axis", "aria-hidden": "true" });
  for (const v of [0, 2000, 4000, 6000, 8000, 10000]) {
    const t = el("span", { class: "axis-t" }, v ? `${v / 1000}k` : "0");
    t.style.left = `${(v / SCALE) * 100}%`;
    axis.append(t);
  }
  box.append(...rows.map(({ label, value, cls, limit }) => {
    const track = el("div", { class: "track", role: "img", "aria-label": t(`${label}: ${fmt(value)} bytes${limit ? `, ${value > LIMIT ? `${fmt(value - LIMIT)} over` : `${fmt(LIMIT - value)} under`} the 8,192-byte limit` : ""}`, `${label}：${fmt(value)} 字节${limit ? `，${value > LIMIT ? `超出 8,192 字节上限 ${fmt(value - LIMIT)} 字节` : `低于 8,192 字节上限 ${fmt(LIMIT - value)} 字节`}` : ""}`) });
    const fill = el("div", { class: `fill ${cls}` });
    fill.style.width = `${Math.max(0.35, Math.min(100, (value / SCALE) * 100))}%`;
    track.append(fill);
    if (limit) { const l = el("div", { class: "limit" }); l.style.left = `${(LIMIT / SCALE) * 100}%`; track.append(l); }
    const delta = limit ? el("span", { class: `delta ${value > LIMIT ? "over" : ""}` }, value > LIMIT ? t(`+${fmt(value - LIMIT)} over 8,192`, `比 8,192 多 ${fmt(value - LIMIT)}`) : t(`${fmt(LIMIT - value)} under 8,192`, `比 8,192 少 ${fmt(LIMIT - value)}`)) : "";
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
    el("td", {}, o.created ? t("Create account", "创建账户") : t("Transfer", "转账")),
    el("td", {}, explorerLink(o.sender, short(o.sender))),
    el("td", {}, sizeCell(o)),
    el("td", { class: "num" }, fmt(o.actual_gas_used)),
    el("td", { class: "num" }, fmt(o.block)),
    el("td", {}, explorerLink(o.user_op_hash, short(o.user_op_hash, 6, 4))),
    el("td", { class: o.success ? "pass" : "fail" }, o.success ? t("Succeeded", "成功") : t("Reverted", "已回滚")),
  ));
}
function opsTable(rows) {
  return el("div", { class: "table-scroll" }, el("table", { class: "t-dense t-ops" },
    el("thead", {}, el("tr", {}, ...[t("Age", "时间"), t("Scheme", "签名方案"), t("Type", "类型"), t("Account", "账户"), t("Operation bytes (line at 8,192)", "操作字节数（标线 8,192）")].map((h) => el("th", {}, h)),
      el("th", { class: "num" }, "Gas"), el("th", { class: "num" }, t("Block", "区块")), el("th", {}, t("Operation", "操作")), el("th", {}, t("Result", "结果")))),
    el("tbody", {}, ...opRows(rows))));
}

// ---------- lookups ----------
async function showAddress(q) {
  const [bal, code, ops, incoming] = await Promise.all([rpc("eth_getBalance", [q, "latest"]), rpc("eth_getCode", [q, "latest"]), getJson(`/api/ops?sender=${q}&limit=50`),
    getJson(`/api/incoming?address=${q}`).catch(() => ({ ops: [], faucet: [] }))]);
  const received = [
    ...incoming.faucet.map((f) => ({ from: el("span", {}, t("PQLane faucet", "PQLane 水龙头")), value: wei("0x" + BigInt(f.amount).toString(16)), ref: explorerLink(f.tx_hash) })),
    ...incoming.ops.map((o) => ({ from: explorerLink(o.sender, short(o.sender)), value: wei("0x" + BigInt(o.value).toString(16)), ref: explorerLink(o.user_op_hash) })),
  ];
  const inTable = el("div", { class: "table-scroll" }, el("table", { class: "t-dense" },
    el("thead", {}, el("tr", {}, el("th", {}, t("From", "来源")), el("th", { class: "num" }, t("Amount", "金额")), el("th", {}, t("Transaction or operation", "交易或操作")))),
    el("tbody", {}, ...received.map((r) => el("tr", {}, el("td", {}, r.from), el("td", { class: "num" }, r.value), el("td", {}, r.ref))))));
  const isPq = code && code !== "0x" && ops.length;
  const type = labelOf(q) ?? (code && code !== "0x" ? (ops.length ? t(`PQ account (${schemeLabel(ops[0].scheme)})`, `后量子账户（${schemeLabel(ops[0].scheme)}）`) : t("Contract", "合约")) : t("No code (externally owned or not deployed yet)", "无代码（外部账户或尚未部署）"));
  const ok = ops.filter((o) => o.success).length;
  sheet(
    el("div", { class: "sheet-head" }, el("div", { class: "sheet-title" },
      el("div", { class: "sheet-tags" }, isPq ? badge("", el("span", { class: `dot ${schemeClass(ops[0].scheme)}` }), schemeLabel(ops[0].scheme)) : badge("", code && code !== "0x" ? t("Contract", "合约") : t("No code", "无代码"))),
      el("h2", {}, labelOf(q) ?? (isPq ? t("PQ account", "后量子账户") : t("Address", "地址"))),
      hashLine(t("Address", "地址"), q))),
    el("div", { class: "sheet-kpis" },
      kpi(t("Balance", "余额"), wei(bal)),
      kpi(t("Operations", "操作数"), fmt(ops.length), ops.length ? t(`${fmt(ok)} succeeded`, `成功 ${fmt(ok)}`) : t("None sent", "尚未发送")),
      kpi(t("Received through PQLane", "经 PQLane 收款"), fmt(received.length), t("faucet and transfers", "水龙头与转账")),
      kpi(t("Last operation", "最近操作"), ops.length ? `#${fmt(ops[0].block)}` : "–", ops.length ? `${ago(Math.max(0, Math.floor(Date.now() / 1000 - ops[0].block_time)))}` : ""),
      kpi(t("Code", "代码"), code && code !== "0x" ? `${fmt((code.length - 2) / 2)}` : "0", t("bytes deployed", "已部署字节")),
      kpi(t("Sponsored", "代付"), fmt(ops.filter((o) => o.sponsored).length), t("by the paymaster", "由 Paymaster 支付"))),
    el("div", { class: "sheet-block" }, kv([[t("Address", "地址"), el("span", { class: "hex" }, q)], [t("Balance", "余额"), wei(bal)], [t("Type", "类型"), type], [t("Operations", "操作数"), fmt(ops.length)]])),
    el("div", { class: "sheet-block" }, el("h3", {}, t("Operations from this address", "该地址发起的操作")), ops.length ? opsTable(ops) : el("p", { class: "muted" }, t("None.", "暂无。"))),
    el("div", { class: "sheet-block" }, el("h3", {}, t("Received through PQLane", "经 PQLane 收款")), received.length ? inTable : el("p", { class: "muted" }, t("Nothing from the faucet or from PQ account transfers.", "暂无来自水龙头或后量子账户转账的资金。"))));
}

async function showHash(q) {
  // A just-sent operation takes a few seconds to be indexed: keep checking for up to 20 s.
  let op, tx, receipt;
  for (let tries = 0; ; tries++) {
    op = await getJson(`/api/op?hash=${q}`).catch(() => null);
    const txHash = op ? op.tx_hash : q;
    [tx, receipt] = await Promise.all([rpc("eth_getTransactionByHash", [txHash]), rpc("eth_getTransactionReceipt", [txHash])]);
    if (op || tx || tries >= 13) break;
    if (tries === 0) state("wait", t("Looking it up…", "查询中…"), [t("A new operation takes a few seconds to appear here. Checking again for up to 20 seconds.", "新操作需要几秒钟才会出现在这里，将在 20 秒内持续重试。")], [el("span", { class: "echo" }, q)]);
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!op && !tx) return state("none", t("Nothing found", "未找到"), [t("No operation or transaction with that hash on PQLane. Check the hash; if you sent it in the last minute, try again shortly.", "PQLane 上没有与该哈希对应的操作或交易。请核对哈希；如果刚在一分钟内发送，请稍后再试。")], [el("span", { class: "echo" }, q), backLink()]);

  let blockTime = op?.block_time;
  if (!blockTime && receipt) blockTime = Number((await rpc("eth_getBlockByNumber", [receipt.blockNumber, false]).catch(() => null))?.timestamp ?? 0) || null;
  const inBundle = receipt ? receipt.logs.filter((l) => l.topics[0] === USER_OP_EVENT).length : null;
  const txStatus = receipt ? (receipt.status === "0x1" ? badge("pass", t("Succeeded", "成功")) : badge("fail", t("Failed", "失败"))) : badge("pend", t("Pending", "待确认"));
  const calldata = tx ? (tx.input.length - 2) / 2 : null;
  const blockNo = op ? op.block : receipt ? Number(BigInt(receipt.blockNumber)) : null;

  const nodes = [];
  if (op) {
    const sc = schemeClass(op.scheme);
    const over = op.packed_bytes - LIMIT;
    nodes.push(
      el("div", { class: "sheet-head" }, el("div", { class: "sheet-title" },
        el("div", { class: "sheet-tags" },
          op.success ? badge("pass", t("Succeeded", "成功")) : badge("fail", t("Reverted", "已回滚")),
          badge("", el("span", { class: `dot ${sc}` }), schemeLabel(op.scheme)),
          badge("", op.created ? t("Create account", "创建账户") : t("Transfer", "转账")),
          badge("", op.sponsored ? t("Sponsored", "代付") : t("Self-paid", "自付"))),
        el("h2", {}, t("Operation", "操作")),
        hashLine(t("Operation", "操作"), op.user_op_hash))),
      el("div", { class: "sheet-kpis" },
        kpi(t("Gas used", "Gas 消耗"), fmt(op.actual_gas_used), t("whole operation", "整个操作")),
        kpi(t("Signature field", "签名字段"), [fmt(op.signature_bytes), el("small", {}, " B")], t("public key + signature", "公钥 + 签名")),
        kpi(t("Whole operation", "操作总大小"), [fmt(op.packed_bytes), el("small", {}, " B")], over > 0 ? t(`${fmt(over)} B over 8,192`, `比 8,192 多 ${fmt(over)} B`) : t(`${fmt(-over)} B under 8,192`, `比 8,192 少 ${fmt(-over)} B`)),
        kpi(t("Block", "区块"), `#${fmt(op.block)}`, inBundle ? t(`${inBundle} operation${inBundle === 1 ? "" : "s"} in the bundle`, `同一打包交易内 ${inBundle} 个操作`) : ""),
        kpi(t("Time (UTC)", "时间（UTC）"), utc(op.block_time).slice(11), `${utc(op.block_time).slice(0, 10)}${t(", ", "，")}${ago(Math.max(0, Math.floor(Date.now() / 1000 - op.block_time)))}`),
        kpi(t("Paid by", "支付方"), op.sponsored ? "Paymaster" : t("Account", "账户"), op.sponsored ? t("PQLane paymaster", "PQLane Paymaster") : t("from its balance", "从账户余额扣除"))),
      el("div", { class: "sheet-size" }, sizeBars([
        { label: t("Signature", "签名"), value: op.signature_bytes, cls: sc },
        { label: t("Operation", "操作"), value: op.packed_bytes, cls: sc, limit: true },
      ])));
  } else {
    nodes.push(
      el("div", { class: "sheet-head" }, el("div", { class: "sheet-title" },
        el("div", { class: "sheet-tags" }, txStatus, inBundle ? badge("", t("Bundle", "打包交易")) : ""),
        el("h2", {}, t("Transaction", "交易")),
        hashLine(t("Transaction", "交易"), tx.hash))),
      el("div", { class: "sheet-kpis" },
        kpi(t("Status", "状态"), receipt ? (receipt.status === "0x1" ? t("Succeeded", "成功") : t("Failed", "失败")) : t("Pending", "待确认")),
        kpi(t("Gas used", "Gas 消耗"), receipt ? fmt(BigInt(receipt.gasUsed)) : "–"),
        kpi("Calldata", [fmt(calldata), el("small", {}, " B")]),
        kpi(t("Block", "区块"), blockNo !== null ? `#${fmt(blockNo)}` : "–"),
        kpi(t("Time (UTC)", "时间（UTC）"), blockTime ? utc(blockTime).slice(11) : "–", blockTime ? utc(blockTime).slice(0, 10) : ""),
        kpi(t("Operations inside", "包含操作"), inBundle !== null ? fmt(inBundle) : "–", t("UserOperationEvent logs", "UserOperationEvent 日志"))));
  }

  const cols = [];
  if (op) {
    cols.push(el("section", {}, el("h3", {}, "UserOperation"), kv([
      [t("Operation hash", "操作哈希"), el("span", { class: "hex" }, op.user_op_hash)],
      [t("Result", "结果"), op.success ? el("span", { class: "pass" }, t("Succeeded", "成功")) : el("span", { class: "fail" }, t("Reverted", "已回滚"))],
      [t("Account", "账户"), explorerLink(op.sender, op.sender)],
      [t("Scheme", "签名方案"), el("span", {}, el("span", { class: `dot ${schemeClass(op.scheme)}` }), schemeLabel(op.scheme))],
      [t("Kind", "类型"), op.created ? t("Create account", "创建账户") : t("Transfer", "转账")],
      [t("Signature field", "签名字段"), t(`${fmt(op.signature_bytes)} bytes`, `${fmt(op.signature_bytes)} 字节`)],
      [t("Whole operation", "操作总大小"), t(`${fmt(op.packed_bytes)} bytes`, `${fmt(op.packed_bytes)} 字节`)],
      [t("Gas used", "Gas 消耗"), fmt(op.actual_gas_used)],
      [t("Paid by", "支付方"), op.sponsored ? t("PQLane paymaster", "PQLane Paymaster") : t("The account", "账户自身")],
      [t("Block", "区块"), t(`${fmt(op.block)} at ${utc(op.block_time)} UTC`, `${fmt(op.block)}，${utc(op.block_time)} UTC`)],
    ])));
  }
  if (tx) {
    cols.push(el("section", {}, el("h3", {}, op ? t("Bundle transaction", "打包交易") : t("Details", "详情")), kv([
      [t("Transaction hash", "交易哈希"), el("span", { class: "hex" }, tx.hash)],
      [t("Status", "状态"), receipt ? (receipt.status === "0x1" ? el("span", { class: "pass" }, t("Succeeded", "成功")) : el("span", { class: "fail" }, t("Failed", "失败"))) : t("Pending", "待确认")],
      [t("From", "发送方"), addrLink(tx.from)],
      [t("To", "接收方"), tx.to ? addrLink(tx.to) : t("Contract creation", "创建合约")],
      [t("Value", "金额"), wei(tx.value)],
      ["Calldata", t(`${fmt(calldata)} bytes`, `${fmt(calldata)} 字节`)],
      [t("Gas used", "Gas 消耗"), receipt ? fmt(BigInt(receipt.gasUsed)) : null],
      [t("Operations in bundle", "打包操作数"), inBundle ? fmt(inBundle) : null],
      [t("Block", "区块"), receipt ? `${fmt(BigInt(receipt.blockNumber))}${blockTime ? t(` at ${utc(blockTime)} UTC`, `，${utc(blockTime)} UTC`) : ""}` : null],
    ])));
  } else if (op) {
    cols.push(el("section", {}, el("h3", {}, t("Bundle transaction", "打包交易")), el("p", { class: "muted small" }, t("The node didn't return the bundle transaction for this operation.", "节点未返回该操作所在的打包交易。"))));
  }
  nodes.push(el("div", { class: "sheet-cols" }, ...cols));
  sheet(...nodes);
}

async function lookup(q) {
  q = q.trim();
  labels = (await config).labels ?? {};
  if (!/^0x[0-9a-fA-F]{40}$|^0x[0-9a-fA-F]{64}$/.test(q)) {
    return state("bad", t("Not a hash or address", "不是有效的哈希或地址"), [t("Enter a 0x-prefixed 32-byte hash (66 characters) or a 20-byte address (42 characters).", "请输入以 0x 开头的 32 字节哈希（66 个字符）或 20 字节地址（42 个字符）。")],
      [el("span", { class: "echo" }, q ? `${q.length > 90 ? q.slice(0, 90) + "…" : q}  ${t(`(${q.length} characters)`, `（${q.length} 个字符）`)}` : t("(empty)", "（空）")), backLink()]);
  }
  state("wait", t("Looking it up…", "查询中…"), [], [el("span", { class: "echo" }, q)]);
  return q.length === 42 ? showAddress(q) : showHash(q);
}
const fail = (err) => state("error", t("Lookup failed", "查询失败"), [el("p", { class: "error-text" }, err.message)], [backLink()]);

// ---------- command bar ----------
const input = $("q");
function hint() {
  const v = input.value.trim();
  const kind = $("q-kind");
  delete kind.dataset.kind;
  if (!v) kind.textContent = t("66 characters for a hash, 42 for an address.", "哈希为 66 个字符，地址为 42 个字符。");
  else if (/^0x[0-9a-fA-F]{64}$/.test(v)) { kind.textContent = t("32-byte hash: operation or transaction", "32 字节哈希：操作或交易"); kind.dataset.kind = "ok"; }
  else if (/^0x[0-9a-fA-F]{40}$/.test(v)) { kind.textContent = t("20-byte address", "20 字节地址"); kind.dataset.kind = "ok"; }
  else if (!/^0x[0-9a-fA-F]*$/.test(v)) { kind.textContent = t("Starts with 0x, then hex digits only", "须以 0x 开头，其后只能是十六进制字符"); kind.dataset.kind = "bad"; }
  else { kind.textContent = t(`${v.length} characters: a hash has 66, an address 42`, `${v.length} 个字符：哈希应为 66 个，地址应为 42 个`); kind.dataset.kind = "bad"; }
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
  history.replaceState(null, "", link(`/explorer?q=${encodeURIComponent(q.trim())}`));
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
  catch { if (seen === null) body.replaceChildren(el("tr", {}, el("td", { colspan: "9", class: "muted" }, t("Operations can't be loaded right now.", "暂时无法加载操作。")))); return; }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fresh = new Set(seen === null || reduced ? [] : rows.map((o) => o.user_op_hash).filter((h) => !seen.has(h)));
  seen = new Set(rows.map((o) => o.user_op_hash));
  body.replaceChildren(...(rows.length ? opRows(rows, fresh) : [el("tr", {}, el("td", { colspan: "9", class: "muted" }, t("No operations yet. ", "暂无操作。"), el("a", { href: link("/try") }, t("Send the first one", "发送第一笔"))))]));
  if (rows.length && !$("q-example").childNodes.length) {
    const b = el("button", { type: "button" }, t(`try the latest: ${short(rows[0].user_op_hash, 6, 4)}`, `试试最新一笔：${short(rows[0].user_op_hash, 6, 4)}`));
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
