// Browser try flow. Bundled with the PQLane client into /js/try.bundle.js.
// Left: the four steps as a rail. Right: an execution receipt that fills in as the run goes.
import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet, describeError } from "../../client/pqlane.mjs";
import { formatEther, parseEther, getAddress } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { el, explorerLink, short, fillOrigin, wireCopy, byteField, ecdsaSignature, splitField, fmt, getJson } from "../public/js/common.js";

const $ = (id) => document.getElementById(id);
const SCHEME = {
  "ml-dsa-44": { name: "ML-DSA-44", kind: "ml", pk: 1312, sig: 2420, pre: "0x71",
    note: "Lattice-based. 1,312-byte public key and 2,420-byte signature; signing is fast." },
  "slh-dsa-sha2-128s": { name: "SLH-DSA-SHA2-128s", kind: "slh", pk: 32, sig: 7856, pre: "0x72",
    note: "Hash-based. 32-byte public key and 7,856-byte signature; signing takes a few seconds and the operation is over 8 KB." },
};
const STEPS = ["scheme", "faucet", "create", "send"];
const TAG = { pending: "Pending", active: "Ready", running: "Running", done: "Done", error: "Failed" };
const STATUS = { sponsoring: "Asking the paymaster…", signing: "Signing with your PQ key…", sending: "Sending to the bundler…", waiting: "Waiting for a block…" };
const ECDSA_BYTES = 65;

let lane, signer, account, funded = false, runStart = 0;
const times = {};
let ticker = 0;

const B = (n) => `${fmt(n)} B`;
const secs = (ms) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);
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
  const b = el("button", { type: "button", class: "rc-copy", "aria-label": `Copy ${what}` }, "Copy");
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(value); b.textContent = "Copied"; } catch { b.textContent = "Failed"; }
    setTimeout(() => (b.textContent = "Copy"), 1400);
  });
  return b;
}
function cell(id, ...nodes) { const d = $(id); d.classList.remove("rc-empty"); d.replaceChildren(...nodes); }
const hashCell = (id, hash, what, a = 8, b = 6) =>
  cell(id, el("a", { href: `/explorer?q=${hash}`, class: "hex", title: hash }, short(hash, a, b)), copyBtn(hash, what));

// ---------- output in the step ----------
function out(id, ...nodes) { $(id).replaceChildren(...nodes); }
function logLine(id, text, cls = "") {
  let log = $(id).querySelector(".log");
  if (!log) { log = el("ol", { class: "log" }); $(id).append(log); }
  const t = runStart ? `+${((performance.now() - runStart) / 1000).toFixed(2)}s` : "";
  log.append(el("li", { class: cls }, el("span", { class: "log-t num" }, t), el("span", {}, text)));
}
function fail(step, outId, err, extra = []) {
  stopTimer(step);
  state(step, "error");
  $(outId).append(el("div", { class: "alert", role: "alert" }, el("strong", {}, "Step failed. "), describeError(err), ...extra));
  receiptState("error", `Failed at step ${STEPS.indexOf(step) + 1}`);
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
$("btn-key").addEventListener("click", () => busy($("btn-key"), "Generating…", async () => {
  out("out-key");
  state("scheme", "running");
  receiptState("running", "Running");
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
    hashCell("rc-account", account.address, "account address", 8, 6);
    cell("rc-keyhash", el("span", { class: "hex", title: signer.ownerKeyHash }, short(signer.ownerKeyHash, 8, 6)), copyBtn(signer.ownerKeyHash, "owner key hash"));
    logLine("out-key", `${SCHEME[sc].name} key pair generated in this tab (${fmt(pkBytes)}-byte public key).`, "ok");
    logLine("out-key", `Account address derived from the key: ${short(account.address, 8, 6)}`, "ok");
    $("btn-faucet").disabled = false;
    $("btn-key").hidden = true;
    receiptState("running", "Key ready");
    $("btn-faucet").focus({ preventScroll: true });
  } catch (e) { fail("scheme", "out-key", e); $("btn-key").disabled = false; }
}));

// ---------- step 2: faucet ----------
$("btn-faucet").addEventListener("click", () => busy($("btn-faucet"), "Solving the puzzle…", async () => {
  out("out-faucet");
  state("faucet", "running");
  receiptState("running", "Running");
  startTimer("faucet");
  $("pow").hidden = false;
  let tries = 0;
  try {
    const proof = await solveChallenge(lane, {
      onProgress: (n, expected) => {
        tries = n;
        $("pow-text").textContent = `${fmt(n)} of about ${fmt(expected)} tries`;
        $("pow-fill").style.width = `${Math.min(100, (n / expected) * 100).toFixed(1)}%`;
        $("btn-faucet").textContent = `Solving the puzzle… ${fmt(n)} of about ${fmt(expected)} tries`;
      },
    });
    tries = proof.nonce + 1;
    $("pow-fill").style.width = "100%";
    $("pow-text").textContent = `Solved in ${fmt(tries)} tries`;
    $("pow").classList.add("solved");
    cell("rc-pow", el("span", { class: "num" }, `${fmt(tries)} tries`));
    logLine("out-faucet", `Puzzle solved in ${fmt(tries)} tries.`, "ok");
    $("btn-faucet").textContent = "Puzzle solved. Sending tBNB and waiting for a block…";
    const r = await requestFaucet(lane, account.address, proof);
    hashCell("rc-faucet-tx", r.txHash, "faucet transaction");
    logLine("out-faucet", `Faucet sent ${lane.policy?.faucetAmount ?? "0.05"} tBNB. Waiting for a block…`);
    await account.chain.waitForTransactionReceipt({ hash: r.txHash, timeout: 30_000 });
    const bal = await account.chain.getBalance({ address: account.address });
    stopTimer("faucet");
    state("faucet", "done");
    state("create", "active");
    cell("rc-balance", el("span", { class: "num" }, `${formatEther(bal)} tBNB`));
    logLine("out-faucet", `Included. Account balance ${formatEther(bal)} tBNB.`, "ok");
    $("btn-faucet").hidden = true;
    $("btn-create").disabled = false;
    funded = true;
    receiptState("running", "Funded");
  } catch (e) {
    if (e.status === 429) {
      // Creating the account is sponsored and needs no tBNB; let people carry on.
      fail("faucet", "out-faucet", e, [el("span", { class: "alert-more" }, "You can still create the account: the paymaster pays for it. Sending in step 4 needs tBNB.")]);
      cell("rc-faucet-tx", el("span", { class: "fail" }, "Limit reached"));
      $("btn-faucet").hidden = true;
      $("pow").hidden = true;
      state("create", "active");
      receiptState("running", "Faucet skipped");
      $("btn-create").disabled = false;
    } else {
      fail("faucet", "out-faucet", e);
      $("btn-faucet").disabled = false;
    }
  }
}));

// ---------- steps 3 and 4: operations ----------
function opCells(prefix, r) {
  hashCell(`rc-${prefix}-op`, r.userOpHash, "UserOperation hash");
  hashCell(`rc-${prefix}-tx`, r.transactionHash, "bundle transaction hash");
  cell(`rc-${prefix}-block`, el("span", { class: "num" }, `#${fmt(r.blockNumber)}`));
  cell(`rc-${prefix}-gas`, el("span", { class: "num" }, r.actualGasUsed.toLocaleString("en-US")));
  if (r.quota) $("rc-quota").textContent = `${r.quota.used} of ${r.quota.limit}`;
}
function resultView(r) {
  const row = (k, v) => el("div", {}, el("dt", {}, k), el("dd", {}, v));
  return el("dl", { class: "result" },
    row("Result", r.success ? el("span", { class: "pass" }, "Included") : el("span", { class: "fail" }, "Reverted")),
    row("Operation", explorerLink(r.userOpHash)),
    row("Gas used", el("span", { class: "num" }, r.actualGasUsed.toLocaleString("en-US"))),
    row("Signature field", el("span", { class: "num" }, `${r.signatureBytes.toLocaleString("en-US")} bytes`)),
    row("Whole operation", el("span", {}, el("span", { class: "num" }, `${r.packedBytes.toLocaleString("en-US")} bytes`),
      r.packedBytes > 8192 ? el("span", { class: "over" }, " over the usual 8,192-byte bundler limit") : "")),
    row("Time to inclusion", el("span", { class: "num" }, `${r.seconds.toFixed(1)} s`)),
    row("Sponsored today", el("span", { class: "num" }, `${r.quota.used} of ${r.quota.limit}`)),
  );
}
function verified(r, what) {
  const s = SCHEME[scheme()];
  receiptState("done", "Verified");
  $("rc-verified").hidden = false;
  $("rc-verified-text").textContent = `${what} in block #${fmt(r.blockNumber)}, checked with the ${s.name} precompile at ${s.pre}.`;
  requestAnimationFrame(() => showInReceipt(null, true));
}
function compare(sc, sigBytes) {
  const s = SCHEME[sc];
  $("rc-compare").hidden = false;
  $("rc-cmp-name").replaceChildren(el("span", { class: `dot ${s.kind}` }), "Yours");
  $("rc-cmp-n").textContent = B(sigBytes);
  $("rc-cmp-bar").className = `rc-cmp-bar ${s.kind}`;
  $("rc-cmp-bar").firstElementChild.style.width = "100%";
  $("rc-cmp-ecdsa").style.width = `${Math.max(0.6, (ECDSA_BYTES / sigBytes) * 100).toFixed(2)}%`;
  $("rc-cmp-note").textContent = `Your signature field is ${Math.round(sigBytes / ECDSA_BYTES)} times the size of the ECDSA signature on the transaction that carried it.`;
}

$("btn-create").addEventListener("click", () => busy($("btn-create"), "Working…", async () => {
  out("out-create");
  state("create", "running");
  receiptState("running", "Running");
  startTimer("create");
  try {
    const r = await account.send({ value: 0n, onStatus: (s) => { $("btn-create").textContent = STATUS[s]; stages("stages-create", s); logLine("out-create", STATUS[s]); } });
    stages("stages-create", "done");
    stopTimer("create");
    state("create", r.success ? "done" : "error");
    opCells("create", r);
    cell("rc-create-packed", el("span", { class: "num" }, B(r.packedBytes)), r.packedBytes > 8192 ? el("span", { class: "rc-flag" }, "over 8,192") : "");
    cell("rc-create-sigb", el("span", { class: "num" }, B(r.signatureBytes)));
    const sc = scheme();
    const s = SCHEME[sc];
    const fig = el("figure", { class: "sigfield" },
      el("figcaption", { class: "sigfield-head" }, el("strong", {}, "Your signature next to the one on the transaction that carried it")));
    const fieldRoot = el("div", { class: "field-compact" });
    fig.append(fieldRoot, el("p", { class: "sigfield-foot" }, "One square per byte, at the same scale as the home page. The bundler wraps your operation in an ordinary ECDSA-signed transaction; your account itself is checked only with the post-quantum signature."));
    logLine("out-create", r.success ? `Account deployed in block #${fmt(r.blockNumber)}.` : "The operation was included but reverted.", r.success ? "ok" : "bad");
    $("out-create").append(resultView(r), fig);
    compare(sc, r.signatureBytes);
    const ecdsa = await ecdsaSignature(r.transactionHash).catch(() => null);
    byteField(fieldRoot, [
      ...(ecdsa ? [{ kind: "ecdsa", label: "ECDSA", hex: ecdsa, note: "The bundle transaction" }] : []),
      { kind: s.kind, label: sc === "ml-dsa-44" ? "ML-DSA-44" : "SLH-DSA", hex: splitField(sc, r.signature).signature, note: "Your operation" },
    ]);
    $("btn-create").hidden = true;
    if (!r.success) { receiptState("error", "Reverted"); return; }
    if (!funded) {
      state("send", "error");
      out("out-send", el("div", { class: "alert", role: "alert" }, "Sending needs tBNB from the faucet, which your network has used up for now. Your account is created; open it in the explorer from step 1."));
      verified(r, "Account created");
      return;
    }
    state("send", "active");
    receiptState("running", "Account live");
    $("recipient").disabled = false;
    $("recipient").value = privateKeyToAddress(generatePrivateKey());
    $("btn-send").disabled = false;
    $("btn-send").focus({ preventScroll: true });
  } catch (e) { fail("create", "out-create", e); $("btn-create").disabled = false; }
}));

$("btn-send").addEventListener("click", () => busy($("btn-send"), "Working…", async () => {
  out("out-send");
  let to;
  try { to = getAddress($("recipient").value.trim()); } catch {
    state("send", "error");
    out("out-send", el("div", { class: "alert", role: "alert" }, "Enter a valid 0x address for the recipient."));
    $("btn-send").disabled = false;
    $("recipient").focus();
    return;
  }
  state("send", "running");
  receiptState("running", "Running");
  startTimer("send");
  try {
    $("recipient").disabled = true;
    const r = await account.send({ to, value: parseEther("0.01"), onStatus: (s) => { $("btn-send").textContent = STATUS[s]; stages("stages-send", s); logLine("out-send", STATUS[s]); } });
    const recv = await account.chain.getBalance({ address: to });
    stages("stages-send", "done");
    stopTimer("send");
    opCells("send", r);
    hashCell("rc-send-to", to, "recipient address");
    cell("rc-send-bal", el("span", { class: "num" }, `${formatEther(recv)} tBNB`));
    if (!r.success) {
      state("send", "error");
      receiptState("error", "Reverted");
      $("out-send").append(resultView(r));
      $("btn-send").hidden = true;
      return;
    }
    state("send", "done");
    logLine("out-send", `Transfer included in block #${fmt(r.blockNumber)}. Recipient balance ${formatEther(recv)} tBNB.`, "ok");
    $("out-send").append(resultView(r),
      el("p", { class: "done-note" }, `Done. Reload the page to try the other scheme with a new key. Each network gets ${lane.policy.faucetPerNetworkPerDay ?? 6} faucet payouts a day. `,
        el("a", { href: "#receipt" }, "See the execution receipt")));
    $("btn-send").hidden = true;
    verified(r, "Transfer included");
  } catch (e) { $("recipient").disabled = false; fail("send", "out-send", e); $("btn-send").disabled = false; }
}));

addEventListener("pagehide", () => signer?.destroy());
fillOrigin();
wireCopy();
