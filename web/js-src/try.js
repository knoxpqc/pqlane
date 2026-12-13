// Browser try flow. Bundled with the PQLane client into /js/try.bundle.js.
// Left: the four steps as a rail. Right: an execution receipt that fills in as the run goes.
import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet, describeError } from "../../client/pqlane.mjs";
import { formatEther, parseEther, getAddress } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { el, explorerLink, short, fillOrigin, wireCopy, byteField, ecdsaSignature, splitField, fmt, getJson, t, link, LANG } from "../public/js/common.js";

const $ = (id) => document.getElementById(id);
const SCHEME = {
  "ml-dsa-44": { name: "ML-DSA-44", kind: "ml", pk: 1312, sig: 2420, pre: "0x71",
    note: t("Lattice-based. 1,312-byte public key and 2,420-byte signature; signing is fast.", "基于格。公钥 1,312 字节，签名 2,420 字节；签名速度快。") },
  "slh-dsa-sha2-128s": { name: "SLH-DSA-SHA2-128s", kind: "slh", pk: 32, sig: 7856, pre: "0x72",
    note: t("Hash-based. 32-byte public key and 7,856-byte signature; signing takes a few seconds and the operation is over 8 KB.", "基于哈希。公钥 32 字节，签名 7,856 字节；签名需要几秒，整个操作超过 8 KB。") },
};
const STEPS = ["scheme", "faucet", "create", "send"];
const TAG = { pending: t("Pending", "未开始"), active: t("Ready", "就绪"), running: t("Running", "进行中"), done: t("Done", "完成"), error: t("Failed", "失败") };
const STATUS = {
  sponsoring: t("Asking the paymaster…", "正在请求 Paymaster 代付…"),
  signing: t("Signing with your PQ key…", "正在用你的后量子密钥签名…"),
  sending: t("Sending to the bundler…", "正在发送给 Bundler…"),
  waiting: t("Waiting for a block…", "正在等待出块…"),
};
const ECDSA_BYTES = 65;

let lane, signer, account, funded = false, runStart = 0;
const times = {};
let ticker = 0;

const B = (n) => `${fmt(n)} B`;
const secs = (ms) => (ms < 1000 ? t(`${Math.max(1, Math.round(ms))} ms`, `${Math.max(1, Math.round(ms))} 毫秒`) : t(`${(ms / 1000).toFixed(1)} s`, `${(ms / 1000).toFixed(1)} 秒`));
const ofN = (used, limit) => t(`${used} of ${limit}`, `${used} / ${limit}`);
const scheme = () => document.querySelector('input[name="scheme"]:checked').value;

// ---------- step state ----------
function state(step, s) {
  const li = $(`step-${step}`);
  li.dataset.state = s;
  li.querySelector("[data-tag]").textContent = TAG[s];
  if (s === "running" || s === "active") li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
  const g = document.querySelector(`.rc-group[data-group="${step}"]`);
  if (g) { g.dataset.state = s; if (s === "running") showInReceipt(g); }
}
// The receipt scrolls inside itself on desktop: keep the group being worked on in view.
function showInReceipt(node, end = false) {
  const sc = document.querySelector(".rc-scroll");
  if (sc.scrollHeight <= sc.clientHeight + 1) return;
  const top = end ? sc.scrollHeight : node.offsetTop - sc.offsetTop;
  sc.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
function startTimer(step) {
  runStart ||= performance.now();
  times[step] = { t0: performance.now() };
  clearInterval(ticker);
  const show = () => {
    const ms = performance.now() - times[step].t0;
    $(`step-${step}`).querySelector("[data-time]").textContent = secs(ms);
    $("rc-total").textContent = secs(performance.now() - runStart);
  };
  show();
  ticker = setInterval(show, 100);
}
function stopTimer(step) {
  clearInterval(ticker);
  const t = times[step];
  if (!t) return;
  t.ms = performance.now() - t.t0;
  $(`step-${step}`).querySelector("[data-time]").textContent = secs(t.ms);
  document.querySelector(`.rc-group[data-group="${step}"] [data-gtime]`).textContent = secs(t.ms);
  $("rc-total").textContent = secs(STEPS.reduce((a, k) => a + (times[k]?.ms ?? 0), 0));
}
function receiptState(s, text) { $("receipt").dataset.state = s; $("rc-state").textContent = text; }

// ---------- receipt cells ----------
function copyBtn(value, what) {
  const b = el("button", { type: "button", class: "rc-copy", "aria-label": t(`Copy ${what}`, `复制${/^[\x21-\x7e]/.test(what) ? " " : ""}${what}`) }, t("Copy", "复制"));
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(value); b.textContent = t("Copied", "已复制"); } catch { b.textContent = t("Failed", "失败"); }
    setTimeout(() => (b.textContent = t("Copy", "复制")), 1400);
  });
  return b;
}
function cell(id, ...nodes) { const d = $(id); d.classList.remove("rc-empty"); d.replaceChildren(...nodes); }
const hashCell = (id, hash, what, a = 8, b = 6) =>
  cell(id, el("a", { href: link(`/explorer?q=${hash}`), class: "hex", title: hash }, short(hash, a, b)), copyBtn(hash, what));

// ---------- output in the step ----------
function out(id, ...nodes) { $(id).replaceChildren(...nodes); }
function logLine(id, text, cls = "") {
  let log = $(id).querySelector(".log");
  if (!log) { log = el("ol", { class: "log" }); $(id).append(log); }
  const t = runStart ? `+${((performance.now() - runStart) / 1000).toFixed(2)}s` : "";
  log.append(el("li", { class: cls }, el("span", { class: "log-t num" }, t), el("span", {}, text)));
}
// Chinese pages: explain known lane, faucet, paymaster and bundler errors in Chinese. Messages come from the server or
// the chain in English; anything not matched here is shown verbatim after 「步骤失败：」. [pattern, Chinese, keep raw?]
const ZH_ERRORS = [
  [/already received devnet tBNB in the last 24 hours/, () => "该地址在过去 24 小时内已领取过开发网 tBNB。", false],
  [/Your network has used its (\d+) faucet payouts.*?next one frees up in (?:(\d+) h )?(\d+) min/s,
    (m) => `你所在的网络在过去 24 小时内已用完 ${m[1]} 次水龙头领取额度，下一次额度将在 ${m[2] ? `${m[2]} 小时 ` : ""}${m[3]} 分钟后释放。`, false],
  [/faucet's daily cap is reached/, () => "水龙头今日总额度已用完，请明天（UTC）再试。", false],
  [/so the faucet can't pay out right now/, () => "开发网当前运行异常，水龙头暂时无法发放（原因见下）。看板会显示恢复时间。", true],
  [/Faucet transaction failed/, () => "水龙头交易发送失败，请重试。", false],
  [/Faucet challenge: HTTP/, () => "无法获取水龙头的工作量证明题目。", true],
  [/Too many requests/, () => "请求过于频繁，请稍后再试。", false],
  [/Daily sponsorship quota reached for this account \((\d+) per day\)/, (m) => `该账户今日的代付额度（每天 ${m[1]} 次）已用完。`, false],
  [/Daily sponsorship quota reached for your network \((\d+) per day\)/, (m) => `你所在网络今日的代付额度（每天 ${m[1]} 次）已用完。`, false],
  [/daily sponsorship budget is used up/, () => "开发网今日的代付 Gas 预算已用完，请明天（UTC）再试。", false],
  [/the sponsorship cap is/, () => "该操作所需的 Gas 超过单笔代付上限。", true],
  [/Gas estimation failed/, () => "Paymaster 估算 Gas 失败，该操作在链上执行可能会失败。", true],
  [/so nothing can be sponsored right now/, () => "开发网当前运行异常，暂时无法代付（原因见下）。这不是你的操作导致的，看板会显示恢复时间。", true],
  [/Sponsorship failed on the server side/, () => "服务器端代付失败，请几秒后重试。", false],
  [/only accepts operations sponsored by the PQLane paymaster/, () => "公共 Bundler 只接受由 PQLane Paymaster 代付的操作。", false],
  [/Can't reach PQLane/, () => "无法连接 PQLane。请检查网络连接，或几分钟后再试。", false],
  [/PQLane isn't working right now/, () => "PQLane 当前无法正常工作（原因见下）。这不是你的操作导致的，看板会显示恢复时间。", true],
  [/account factory isn't answering/, () => "当前链上的 PQLane 账户工厂合约没有响应，通常说明开发网正在重置。这不是你的操作导致的，请几分钟后再试，或查看看板。", false],
  [/Timed out waiting for/, () => "等待操作上链超时（90 秒）。", true],
  [/Bundler returned an unexpected userOpHash/, () => "Bundler 返回的 userOpHash 与本地计算的不一致。", false],
  [/\bAA\d\d\b/, () => "操作被 EntryPoint 入口合约拒绝。", true],
  [/^eth_sendUserOperation:/, () => "Bundler 拒绝了该操作。", true],
  [/^pm_sponsorUserOperation:/, () => "Paymaster 拒绝代付该操作。", true],
  [/Failed to fetch|NetworkError|Load failed/, () => "网络请求失败，请检查网络连接后重试。", true],
];
function errorText(err) {
  const raw = describeError(err);
  if (LANG !== "zh") return [el("strong", {}, "Step failed. "), raw];
  for (const [re, zh, keepRaw] of ZH_ERRORS) {
    const m = raw.match(re);
    if (m) return [el("strong", {}, "步骤失败。"), zh(m), ...(keepRaw ? [el("span", { class: "alert-raw" }, "原始信息：", el("span", { lang: "en" }, raw))] : [])];
  }
  return [el("strong", {}, "步骤失败："), el("span", { lang: "en" }, raw)];
}
function fail(step, outId, err, extra = []) {
  stopTimer(step);
  state(step, "error");
  $(outId).append(el("div", { class: "alert", role: "alert" }, ...errorText(err), ...extra));
  receiptState("error", t(`Failed at step ${STEPS.indexOf(step) + 1}`, `第 ${STEPS.indexOf(step) + 1} 步失败`));
}
async function busy(btn, label, fn) {
  const was = btn.textContent;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = label;
  try { await fn(); } finally { btn.textContent = was; btn.removeAttribute("aria-busy"); }
}
function stages(id, s) {
  const order = ["sponsoring", "signing", "sending", "waiting"];
  const i = order.indexOf(s);
  for (const li of $(id).children) {
    const j = order.indexOf(li.dataset.stage);
    li.dataset.state = s === "done" || j < i ? "done" : j === i ? "now" : "";
  }
}

// ---------- scheme choice ----------
function showScheme(value) {
  const s = SCHEME[value];
  $("scheme-note").textContent = s.note;
  cell("rc-scheme", el("span", { class: `dot ${s.kind}` }), s.name);
  $("rc-precompile").textContent = s.pre;
  $("rc-pk").textContent = B(s.pk);
  $("rc-sig").textContent = B(s.sig);
  $("receipt").dataset.scheme = s.kind;
}
{
  // /try?scheme=… (from the /why page) preselects a scheme.
  const want = new URLSearchParams(location.search).get("scheme");
  const pick = want && document.querySelector(`input[name="scheme"][value="${CSS.escape(want)}"]`);
  if (pick) pick.checked = true;
  showScheme(scheme());
}
for (const r of document.querySelectorAll('input[name="scheme"]')) r.addEventListener("change", () => showScheme(r.value));

// Limits text from the lane's own config (read-only).
getJson("/api/config").then((c) => {
  const p = c.policy ?? {};
  const set = (id, v) => { if (v !== undefined && v !== null) $(id).textContent = String(v); };
  set("lim-faucet-amt", p.faucetAmount); set("lim-faucet-net", p.faucetPerNetworkPerDay);
  set("lim-ops-acct", p.opsPerAccountPerDay); set("lim-ops-net", p.opsPerNetworkPerDay); set("lim-pow", p.powBits);
}).catch(() => {});

// ---------- step 1: key ----------
$("btn-key").addEventListener("click", () => busy($("btn-key"), t("Generating…", "正在生成…"), async () => {
  out("out-key");
  state("scheme", "running");
  receiptState("running", t("Running", "进行中"));
  startTimer("scheme");
  try {
    lane ??= await loadLane(location.origin);
    signer?.destroy();
    const sc = scheme();
    signer = createSigner(sc);
    account = await createAccount(lane, signer);
    for (const r of document.querySelectorAll('input[name="scheme"]')) r.disabled = true;
    $("schemes").classList.add("locked");
    stopTimer("scheme");
    state("scheme", "done");
    state("faucet", "active");
    const pkBytes = (signer.publicKeyHex.length - 2) / 2;
    $("rc-pk").textContent = B(pkBytes);
    hashCell("rc-account", account.address, t("account address", "账户地址"), 8, 6);
    cell("rc-keyhash", el("span", { class: "hex", title: signer.ownerKeyHash }, short(signer.ownerKeyHash, 8, 6)), copyBtn(signer.ownerKeyHash, t("owner key hash", "所有者密钥哈希")));
    logLine("out-key", t(`${SCHEME[sc].name} key pair generated in this tab (${fmt(pkBytes)}-byte public key).`, `已在当前标签页生成 ${SCHEME[sc].name} 密钥对（公钥 ${fmt(pkBytes)} 字节）。`), "ok");
    logLine("out-key", t(`Account address derived from the key: ${short(account.address, 8, 6)}`, `由密钥推导出的账户地址：${short(account.address, 8, 6)}`), "ok");
    $("btn-faucet").disabled = false;
    $("btn-key").hidden = true;
    receiptState("running", t("Key ready", "密钥就绪"));
    $("btn-faucet").focus({ preventScroll: true });
  } catch (e) { fail("scheme", "out-key", e); $("btn-key").disabled = false; }
}));

// ---------- step 2: faucet ----------
$("btn-faucet").addEventListener("click", () => busy($("btn-faucet"), t("Solving the puzzle…", "正在计算工作量证明…"), async () => {
  out("out-faucet");
  state("faucet", "running");
  receiptState("running", t("Running", "进行中"));
  startTimer("faucet");
  $("pow").hidden = false;
  let tries = 0;
  try {
    const proof = await solveChallenge(lane, {
      onProgress: (n, expected) => {
        tries = n;
        $("pow-text").textContent = t(`${fmt(n)} of about ${fmt(expected)} tries`, `已尝试 ${fmt(n)} 次，预计约 ${fmt(expected)} 次`);
        $("pow-fill").style.width = `${Math.min(100, (n / expected) * 100).toFixed(1)}%`;
        $("btn-faucet").textContent = t(`Solving the puzzle… ${fmt(n)} of about ${fmt(expected)} tries`, `正在计算工作量证明… ${fmt(n)} / 约 ${fmt(expected)} 次`);
      },
    });
    tries = proof.nonce + 1;
    $("pow-fill").style.width = "100%";
    $("pow-text").textContent = t(`Solved in ${fmt(tries)} tries`, `已完成，共尝试 ${fmt(tries)} 次`);
    $("pow").classList.add("solved");
    cell("rc-pow", el("span", { class: "num" }, t(`${fmt(tries)} tries`, `${fmt(tries)} 次`)));
    logLine("out-faucet", t(`Puzzle solved in ${fmt(tries)} tries.`, `工作量证明已完成，共尝试 ${fmt(tries)} 次。`), "ok");
    $("btn-faucet").textContent = t("Puzzle solved. Sending tBNB and waiting for a block…", "工作量证明已完成，正在发送 tBNB 并等待出块…");
    const r = await requestFaucet(lane, account.address, proof);
    hashCell("rc-faucet-tx", r.txHash, t("faucet transaction", "水龙头交易"));
    logLine("out-faucet", t(`Faucet sent ${lane.policy?.faucetAmount ?? "0.05"} tBNB. Waiting for a block…`, `水龙头已发送 ${lane.policy?.faucetAmount ?? "0.05"} tBNB，正在等待出块…`));
    await account.chain.waitForTransactionReceipt({ hash: r.txHash, timeout: 30_000 });
    const bal = await account.chain.getBalance({ address: account.address });
    stopTimer("faucet");
    state("faucet", "done");
    state("create", "active");
    cell("rc-balance", el("span", { class: "num" }, `${formatEther(bal)} tBNB`));
    logLine("out-faucet", t(`Included. Account balance ${formatEther(bal)} tBNB.`, `已上链。账户余额 ${formatEther(bal)} tBNB。`), "ok");
    $("btn-faucet").hidden = true;
    $("btn-create").disabled = false;
    funded = true;
    receiptState("running", t("Funded", "已到账"));
  } catch (e) {
    if (e.status === 429) {
      // Creating the account is sponsored and needs no tBNB; let people carry on.
      fail("faucet", "out-faucet", e, [el("span", { class: "alert-more" }, t("You can still create the account: the paymaster pays for it. Sending in step 4 needs tBNB.", "你仍然可以创建账户：费用由 Paymaster 代付。第 4 步的转账需要 tBNB。"))]);
      cell("rc-faucet-tx", el("span", { class: "fail" }, t("Limit reached", "已达上限")));
      $("btn-faucet").hidden = true;
      $("pow").hidden = true;
      state("create", "active");
      receiptState("running", t("Faucet skipped", "已跳过水龙头"));
      $("btn-create").disabled = false;
    } else {
      fail("faucet", "out-faucet", e);
      $("btn-faucet").disabled = false;
    }
  }
}));

// ---------- steps 3 and 4: operations ----------
function opCells(prefix, r) {
  hashCell(`rc-${prefix}-op`, r.userOpHash, t("UserOperation hash", "UserOperation 哈希"));
  hashCell(`rc-${prefix}-tx`, r.transactionHash, t("bundle transaction hash", "打包交易哈希"));
  cell(`rc-${prefix}-block`, el("span", { class: "num" }, `#${fmt(r.blockNumber)}`));
  cell(`rc-${prefix}-gas`, el("span", { class: "num" }, r.actualGasUsed.toLocaleString("en-US")));
  if (r.quota) $("rc-quota").textContent = ofN(r.quota.used, r.quota.limit);
}
function resultView(r) {
  const row = (k, v) => el("div", {}, el("dt", {}, k), el("dd", {}, v));
  return el("dl", { class: "result" },
    row(t("Result", "结果"), r.success ? el("span", { class: "pass" }, t("Included", "已上链")) : el("span", { class: "fail" }, t("Reverted", "已回滚"))),
    row(t("Operation", "操作"), explorerLink(r.userOpHash)),
    row(t("Gas used", "Gas 用量"), el("span", { class: "num" }, r.actualGasUsed.toLocaleString("en-US"))),
    row(t("Signature field", "签名字段"), el("span", { class: "num" }, t(`${r.signatureBytes.toLocaleString("en-US")} bytes`, `${r.signatureBytes.toLocaleString("en-US")} 字节`))),
    row(t("Whole operation", "完整操作"), el("span", {}, el("span", { class: "num" }, t(`${r.packedBytes.toLocaleString("en-US")} bytes`, `${r.packedBytes.toLocaleString("en-US")} 字节`)),
      r.packedBytes > 8192 ? el("span", { class: "over" }, t(" over the usual 8,192-byte bundler limit", "超过 Bundler 常规的 8,192 字节上限")) : "")),
    row(t("Time to inclusion", "上链耗时"), el("span", { class: "num" }, t(`${r.seconds.toFixed(1)} s`, `${r.seconds.toFixed(1)} 秒`))),
    row(t("Sponsored today", "今日已代付"), el("span", { class: "num" }, ofN(r.quota.used, r.quota.limit))),
  );
}
function verified(r, what) {
  const s = SCHEME[scheme()];
  receiptState("done", t("Verified", "已验证"));
  $("rc-verified").hidden = false;
  $("rc-verified-text").textContent = t(`${what} in block #${fmt(r.blockNumber)}, checked with the ${s.name} precompile at ${s.pre}.`,
    `${what}，区块 #${fmt(r.blockNumber)}，由 ${s.pre} 的 ${s.name} 预编译合约验证。`);
  requestAnimationFrame(() => showInReceipt(null, true));
}
function compare(sc, sigBytes) {
  const s = SCHEME[sc];
  $("rc-compare").hidden = false;
  $("rc-cmp-name").replaceChildren(el("span", { class: `dot ${s.kind}` }), t("Yours", "你的"));
  $("rc-cmp-n").textContent = B(sigBytes);
  $("rc-cmp-bar").className = `rc-cmp-bar ${s.kind}`;
  $("rc-cmp-bar").firstElementChild.style.width = "100%";
  $("rc-cmp-ecdsa").style.width = `${Math.max(0.6, (ECDSA_BYTES / sigBytes) * 100).toFixed(2)}%`;
  $("rc-cmp-note").textContent = t(`Your signature field is ${Math.round(sigBytes / ECDSA_BYTES)} times the size of the ECDSA signature on the transaction that carried it.`,
    `你的签名字段大小是承载它的交易上 ECDSA 签名的 ${Math.round(sigBytes / ECDSA_BYTES)} 倍。`);
}

$("btn-create").addEventListener("click", () => busy($("btn-create"), t("Working…", "处理中…"), async () => {
  out("out-create");
  state("create", "running");
  receiptState("running", t("Running", "进行中"));
  startTimer("create");
  try {
    const r = await account.send({ value: 0n, onStatus: (s) => { $("btn-create").textContent = STATUS[s]; stages("stages-create", s); logLine("out-create", STATUS[s]); } });
    stages("stages-create", "done");
    stopTimer("create");
    state("create", r.success ? "done" : "error");
    opCells("create", r);
    cell("rc-create-packed", el("span", { class: "num" }, B(r.packedBytes)), r.packedBytes > 8192 ? el("span", { class: "rc-flag" }, t("over 8,192", "超过 8,192")) : "");
    cell("rc-create-sigb", el("span", { class: "num" }, B(r.signatureBytes)));
    const sc = scheme();
    const s = SCHEME[sc];
    const fig = el("figure", { class: "sigfield" },
      el("figcaption", { class: "sigfield-head" }, el("strong", {}, t("Your signature next to the one on the transaction that carried it", "你的签名与承载它的交易签名对比"))));
    const fieldRoot = el("div", { class: "field-compact" });
    fig.append(fieldRoot, el("p", { class: "sigfield-foot" }, t("One square per byte, at the same scale as the home page. The bundler wraps your operation in an ordinary ECDSA-signed transaction; your account itself is checked only with the post-quantum signature.", "每个方块代表 1 个字节，比例与首页相同。Bundler 会把你的操作装进一笔普通的 ECDSA 签名交易；你的账户本身只通过后量子签名验证。")));
    logLine("out-create", r.success ? t(`Account deployed in block #${fmt(r.blockNumber)}.`, `账户已在区块 #${fmt(r.blockNumber)} 部署。`) : t("The operation was included but reverted.", "操作已上链，但执行被回滚。"), r.success ? "ok" : "bad");
    $("out-create").append(resultView(r), fig);
    compare(sc, r.signatureBytes);
    const ecdsa = await ecdsaSignature(r.transactionHash).catch(() => null);
    byteField(fieldRoot, [
      ...(ecdsa ? [{ kind: "ecdsa", label: "ECDSA", hex: ecdsa, note: t("The bundle transaction", "打包交易") }] : []),
      { kind: s.kind, label: sc === "ml-dsa-44" ? "ML-DSA-44" : "SLH-DSA", hex: splitField(sc, r.signature).signature, note: t("Your operation", "你的操作") },
    ]);
    $("btn-create").hidden = true;
    if (!r.success) { receiptState("error", t("Reverted", "已回滚")); return; }
    if (!funded) {
      state("send", "error");
      out("out-send", el("div", { class: "alert", role: "alert" }, t("Sending needs tBNB from the faucet, which your network has used up for now. Your account is created; open it in the explorer from step 1.", "转账需要水龙头发放的 tBNB，而你所在网络的领取额度暂时已用完。账户已经创建好，可以从第 1 步的账户地址在浏览器中查看。")));
      verified(r, t("Account created", "账户已创建"));
      return;
    }
    state("send", "active");
    receiptState("running", t("Account live", "账户已就绪"));
    $("recipient").disabled = false;
    $("recipient").value = privateKeyToAddress(generatePrivateKey());
    $("btn-send").disabled = false;
    $("btn-send").focus({ preventScroll: true });
  } catch (e) { fail("create", "out-create", e); $("btn-create").disabled = false; }
}));

$("btn-send").addEventListener("click", () => busy($("btn-send"), t("Working…", "处理中…"), async () => {
  out("out-send");
  let to;
  try { to = getAddress($("recipient").value.trim()); } catch {
    state("send", "error");
    out("out-send", el("div", { class: "alert", role: "alert" }, t("Enter a valid 0x address for the recipient.", "请输入有效的 0x 收款地址。")));
    $("btn-send").disabled = false;
    $("recipient").focus();
    return;
  }
  state("send", "running");
  receiptState("running", t("Running", "进行中"));
  startTimer("send");
  try {
    $("recipient").disabled = true;
    const r = await account.send({ to, value: parseEther("0.01"), onStatus: (s) => { $("btn-send").textContent = STATUS[s]; stages("stages-send", s); logLine("out-send", STATUS[s]); } });
    const recv = await account.chain.getBalance({ address: to });
    stages("stages-send", "done");
    stopTimer("send");
    opCells("send", r);
    hashCell("rc-send-to", to, t("recipient address", "收款地址"));
    cell("rc-send-bal", el("span", { class: "num" }, `${formatEther(recv)} tBNB`));
    if (!r.success) {
      state("send", "error");
      receiptState("error", t("Reverted", "已回滚"));
      $("out-send").append(resultView(r));
      $("btn-send").hidden = true;
      return;
    }
    state("send", "done");
    logLine("out-send", t(`Transfer included in block #${fmt(r.blockNumber)}. Recipient balance ${formatEther(recv)} tBNB.`, `转账已在区块 #${fmt(r.blockNumber)} 上链。收款地址余额 ${formatEther(recv)} tBNB。`), "ok");
    $("out-send").append(resultView(r),
      el("p", { class: "done-note" }, t(`Done. Reload the page to try the other scheme with a new key. Each network gets ${lane.policy.faucetPerNetworkPerDay ?? 6} faucet payouts a day. `,
        `完成。刷新页面即可用新密钥体验另一种签名方案。每个网络每天可从水龙头领取 ${lane.policy.faucetPerNetworkPerDay ?? 6} 次。`),
        el("a", { href: "#receipt" }, t("See the execution receipt", "查看执行回执"))));
    $("btn-send").hidden = true;
    verified(r, t("Transfer included", "转账已上链"));
  } catch (e) { $("recipient").disabled = false; fail("send", "out-send", e); $("btn-send").disabled = false; }
}));

addEventListener("pagehide", () => signer?.destroy());
fillOrigin();
wireCopy();
