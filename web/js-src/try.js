// Browser try flow. Bundled with the PQLane client into /js/try.bundle.js.
import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet, describeError } from "../../client/pqlane.mjs";
import { formatEther, parseEther, getAddress } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { el, explorerLink, short, fillOrigin, wireCopy, byteField, ecdsaSignature, splitField, fmt } from "../public/js/common.js";

const $ = (id) => document.getElementById(id);
const NOTES = {
  "ml-dsa-44": "Lattice-based. 1,312-byte public key and 2,420-byte signature; signing is fast.",
  "slh-dsa-sha2-128s": "Hash-based. 32-byte public key and 7,856-byte signature; signing takes a few seconds and the operation is over 8 KB.",
};
let lane, signer, account, funded = false;

function state(step, s) { $(`step-${step}`).dataset.state = s; }
function out(id, ...nodes) { const o = $(id); o.replaceChildren(...nodes); }
function kv(pairs) {
  const dl = el("dl", { class: "kv" });
  for (const [k, v] of pairs) dl.append(el("dt", {}, k), el("dd", {}, v));
  return dl;
}
function fail(step, outId, err) {
  state(step, "error");
  out(outId, el("p", { class: "error-text", role: "alert" }, describeError(err)));
}
async function busy(btn, label, fn) {
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try { await fn(); } finally { btn.textContent = was; }
}

// /try?scheme=… (from the /why page) preselects a scheme.
{
  const want = new URLSearchParams(location.search).get("scheme");
  const pick = want && document.querySelector(`input[name="scheme"][value="${CSS.escape(want)}"]`);
  if (pick) { pick.checked = true; $("scheme-note").textContent = NOTES[pick.value]; }
}
for (const r of document.querySelectorAll('input[name="scheme"]')) {
  r.addEventListener("change", () => { $("scheme-note").textContent = NOTES[r.value]; });
}

$("btn-key").addEventListener("click", () => busy($("btn-key"), "Generating…", async () => {
  try {
    lane ??= await loadLane(location.origin);
    signer?.destroy();
    const scheme = document.querySelector('input[name="scheme"]:checked').value;
    signer = createSigner(scheme);
    account = await createAccount(lane, signer);
    for (const r of document.querySelectorAll('input[name="scheme"]')) r.disabled = true;
    state("scheme", "done");
    state("faucet", "active");
    out("out-key", kv([
      ["Account", explorerLink(account.address, account.address)],
      ["Owner key hash", el("span", { class: "hex" }, short(signer.ownerKeyHash, 10, 8))],
    ]));
    $("btn-faucet").disabled = false;
    $("btn-key").hidden = true;
  } catch (e) { fail("scheme", "out-key", e); $("btn-key").disabled = false; }
}));

$("btn-faucet").addEventListener("click", () => busy($("btn-faucet"), "Solving the puzzle…", async () => {
  try {
    const proof = await solveChallenge(lane, {
      onProgress: (n, expected) => { $("btn-faucet").textContent = `Solving the puzzle… ${fmt(n)} of about ${fmt(expected)} tries`; },
    });
    $("btn-faucet").textContent = "Puzzle solved. Sending tBNB and waiting for a block…";
    const r = await requestFaucet(lane, account.address, proof);
    await account.chain.waitForTransactionReceipt({ hash: r.txHash, timeout: 30_000 });
    const bal = await account.chain.getBalance({ address: account.address });
    state("faucet", "done");
    state("create", "active");
    out("out-faucet", kv([["Balance", `${formatEther(bal)} tBNB`], ["Transaction", explorerLink(r.txHash)]]));
    $("btn-faucet").hidden = true;
    $("btn-create").disabled = false;
    funded = true;
  } catch (e) {
    fail("faucet", "out-faucet", e);
    if (e.status === 429) {
      // Creating the account is sponsored and needs no tBNB; let people carry on.
      $("btn-faucet").hidden = true;
      state("create", "active");
      $("btn-create").disabled = false;
    } else $("btn-faucet").disabled = false;
  }
}));

const STATUS = { sponsoring: "Asking the paymaster…", signing: "Signing with your PQ key…", sending: "Sending to the bundler…", waiting: "Waiting for a block…" };

function resultView(r) {
  return kv([
    ["Result", r.success ? el("span", { class: "pass" }, "Included") : el("span", { class: "fail" }, "Reverted")],
    ["Operation", explorerLink(r.userOpHash)],
    ["Gas used", r.actualGasUsed.toLocaleString("en-US")],
    ["Signature field", `${r.signatureBytes.toLocaleString("en-US")} bytes`],
    ["Whole operation", `${r.packedBytes.toLocaleString("en-US")} bytes${r.packedBytes > 8192 ? " (over the usual 8,192-byte bundler limit)" : ""}`],
    ["Time to inclusion", `${r.seconds.toFixed(1)} s`],
    ["Sponsored today", `${r.quota.used} of ${r.quota.limit}`],
  ]);
}

$("btn-create").addEventListener("click", () => busy($("btn-create"), "Working…", async () => {
  try {
    const r = await account.send({ value: 0n, onStatus: (s) => { $("btn-create").textContent = STATUS[s]; } });
    state("create", "done");
    state("send", "active");
    const scheme = document.querySelector('input[name="scheme"]:checked').value;
    const fig = el("figure", { class: "sigfield yours" },
      el("figcaption", { class: "sigfield-head" }, "Your signature next to the one on the transaction that carried it"));
    const fieldRoot = el("div", { class: "field-compact" });
    fig.append(fieldRoot, el("p", { class: "sigfield-foot" }, "One square per byte, at the same scale as the home page. The bundler wraps your operation in an ordinary ECDSA-signed transaction; your account itself is checked only with the post-quantum signature."));
    out("out-create", resultView(r), fig);
    const ecdsa = await ecdsaSignature(r.transactionHash).catch(() => null);
    byteField(fieldRoot, [
      ...(ecdsa ? [{ kind: "ecdsa", label: "ECDSA", hex: ecdsa, note: "The bundle transaction" }] : []),
      { kind: scheme === "ml-dsa-44" ? "ml" : "slh", label: scheme === "ml-dsa-44" ? "ML-DSA-44" : "SLH-DSA", hex: splitField(scheme, r.signature).signature, note: "Your operation" },
    ]);
    $("btn-create").hidden = true;
    if (!funded) {
      state("send", "error");
      out("out-send", el("p", {}, "Sending needs tBNB from the faucet, which your network has used up for now. Your account is created; open it in the explorer from step 1."));
      return;
    }
    $("recipient").disabled = false;
    $("recipient").value = privateKeyToAddress(generatePrivateKey());
    $("btn-send").disabled = false;
  } catch (e) { fail("create", "out-create", e); $("btn-create").disabled = false; }
}));

$("btn-send").addEventListener("click", () => busy($("btn-send"), "Working…", async () => {
  try {
    let to;
    try { to = getAddress($("recipient").value.trim()); } catch { throw new Error("Enter a valid 0x address for the recipient."); }
    const r = await account.send({ to, value: parseEther("0.01"), onStatus: (s) => { $("btn-send").textContent = STATUS[s]; } });
    const recv = await account.chain.getBalance({ address: to });
    state("send", "done");
    out("out-send", resultView(r), kv([["Recipient balance", `${formatEther(recv)} tBNB`]]),
      el("p", {}, `Done. Reload the page to try the other scheme with a new key. Each network gets ${lane.policy.faucetPerNetworkPerDay ?? 6} faucet payouts a day.`));
    $("btn-send").hidden = true;
    $("recipient").disabled = true;
  } catch (e) { fail("send", "out-send", e); $("btn-send").disabled = false; }
}));

addEventListener("pagehide", () => signer?.destroy());
fillOrigin();
wireCopy();
