// PQLane smoke checks S3 (gas boundary), S4, S5, S6, S7, S9.
// Usage: node smoke.mjs <lane URL as seen by a normal user> [--node http://127.0.0.1:8545]
// Run it from a NON-exempt address, or the quota checks will not trigger. On the server itself:
//   SOURCE_IP=127.0.0.2 node --import ./test/from-ip.mjs test/smoke.mjs http://127.0.0.1:8717
import { readFileSync } from "node:fs";
import {
  createPublicClient, http, parseAbi, getAddress, encodeFunctionData, toHex, concat, parseEther, keccak256, pad,
} from "viem";
import { getUserOperationHash } from "viem/account-abstraction";
import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet } from "../pqlane.mjs";

const args = process.argv.slice(2);
const LANE = args[0] ?? "http://127.0.0.1:8717";
const results = [];
const check = (id, name, pass, detail = "") => { results.push({ id, name, pass, detail }); console.log(`${pass === null ? "BLOCKED" : pass ? "PASS" : "FAIL"}  ${id} ${name}${detail ? ` | ${detail}` : ""}`); };
async function rpcTo(url, method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return r.json();
}
const lane = await loadLane(LANE);
const chain = createPublicClient({ transport: http(lane.rpcUrl) });
const vec = (n) => readFileSync(new URL(`../../vectors/${n}.hex`, import.meta.url), "utf8").trim();

// ---------- S3: gas boundary through a contract-style STATICCALL with fixed gas ----------
// Probe: [addr word][gas word][payload] -> STATICCALL(gas, addr, payload) -> [ret word][ok word]
const PROBE = "0x6040360380604060003760206000826000600035602035fa60205260406000f3";
const PROBE_ADDR = "0x000000000000000000000000000000000000c0de";
async function callWithGas(addr, gas, payload) {
  const data = concat([pad(addr, { size: 32 }), pad(toHex(gas), { size: 32 }), payload]);
  const out = await chain.request({ method: "eth_call", params: [{ to: PROBE_ADDR, data, gas: "0x1c9c380" }, "latest", { [PROBE_ADDR]: { code: PROBE } }] });
  return { ret: out.slice(0, 66), ok: BigInt("0x" + out.slice(66, 130)) === 1n };
}
for (const [addr, payload, need, name] of [["0x0000000000000000000000000000000000000071", vec("ml_good"), 10_000n, "ML-DSA-44"], ["0x0000000000000000000000000000000000000072", vec("slh_good"), 60_000n, "SLH-DSA"]]) {
  const under = await callWithGas(addr, need - 1n, payload);
  const exact = await callWithGas(addr, need, payload);
  check("S3", `${name} staticcall fails at ${need - 1n} gas, succeeds at ${need}`, !under.ok && exact.ok && BigInt(exact.ret) === 1n, `under.ok=${under.ok} exact.ok=${exact.ok} ret=${BigInt(exact.ret)}`);
}

// ---------- S4: contracts ----------
const addrs = JSON.parse(readFileSync(new URL("../../data/addresses.json", import.meta.url), "utf8"));
for (const k of ["entryPoint", "factory", "paymaster"]) {
  const code = await chain.getCode({ address: lane[k] });
  check("S4", `${k} has code and matches addresses.json`, !!code && code !== "0x" && getAddress(lane[k]) === getAddress(addrs[k]), lane[k]);
}
const ep = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const dep = await chain.readContract({ address: lane.entryPoint, abi: ep, functionName: "balanceOf", args: [lane.paymaster] });
check("S4", "paymaster deposit above alarm (500 tBNB)", dep > parseEther("500"), `${Number(dep / 10n ** 15n) / 1000} tBNB`);

// ---------- S5: bundler ----------
const eps = await rpcTo(lane.bundlerUrl, "eth_supportedEntryPoints", []);
check("S5", "eth_supportedEntryPoints returns our EntryPoint", (eps.result ?? []).some((a) => getAddress(a) === getAddress(lane.entryPoint)));
const bcid = await rpcTo(lane.bundlerUrl, "eth_chainId", []);
check("S5", "bundler chainId matches node", Number(bcid.result) === lane.chainId, String(Number(bcid.result)));

const sizes = {};
for (const scheme of ["ml-dsa-44", "slh-dsa-sha2-128s"]) {
  const s = createSigner(scheme);
  const a = await createAccount(lane, s);
  const r = await a.send({ value: 0n });
  sizes[scheme] = r;
  check("S5", `sponsored ${scheme} op included within 10 s`, r.success && r.seconds <= 10, `${r.packedBytes} B, ${r.actualGasUsed} gas, ${r.seconds}s`);
  if (scheme === "slh-dsa-sha2-128s") check("S5", "SLH-DSA signature 7,856 B and op over 8,192 B", r.signatureBytes === 32 + 7856 && r.packedBytes > 8192, `${r.signatureBytes} / ${r.packedBytes}`);
  s.destroy();
}

// Tampered PQ signature: sponsor normally, then sign with a different key of the same scheme.
{
  const s = createSigner("ml-dsa-44");
  const other = createSigner("ml-dsa-44");
  const a = await createAccount(lane, s);
  const fAbi = parseAbi(["function createAccount(uint8,bytes32,bytes32)", "function execute(address,uint256)"]);
  const gasPrice = await chain.getGasPrice();
  const draft = {
    sender: a.address, nonce: 0n, factory: lane.factory,
    factoryData: encodeFunctionData({ abi: fAbi, functionName: "createAccount", args: [s.id, s.ownerKeyHash, pad("0x00", { size: 32 })] }),
    callData: encodeFunctionData({ abi: fAbi, functionName: "execute", args: [a.address, 0n] }),
    maxFeePerGas: gasPrice, maxPriorityFeePerGas: gasPrice, signature: s.dummySignature,
  };
  const hex = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? toHex(v) : v]));
  const sp = await rpcTo(lane.paymasterUrl, "pm_sponsorUserOperation", [hex(draft), lane.entryPoint]);
  const { validUntil, quota, ...fields } = sp.result;
  const op = { ...draft, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, /GasLimit|Gas$|PerGas/.test(k) ? BigInt(v) : v])) };
  const h = getUserOperationHash({ userOperation: op, entryPointAddress: lane.entryPoint, entryPointVersion: "0.8", chainId: lane.chainId });
  op.signature = concat([s.publicKeyHex, `0x${other.sign(h).slice(2 + 2 * 1312)}`]); // right key, signature from a different key
  const sent = await rpcTo(lane.bundlerUrl, "eth_sendUserOperation", [hex(op), lane.entryPoint]);
  check("S5", "op with a forged PQ signature is rejected", !!sent.error, sent.error?.message?.slice(0, 100) ?? "ACCEPTED");
  s.destroy(); other.destroy();
}
{
  const sent = await rpcTo(lane.bundlerUrl, "eth_sendUserOperation", [{ sender: "0x0000000000000000000000000000000000000001", nonce: "0x0", callData: "0x", callGasLimit: "0x0", verificationGasLimit: "0x0", preVerificationGas: "0x0", maxFeePerGas: "0x0", maxPriorityFeePerGas: "0x0", signature: "0x" }, lane.entryPoint]);
  check("S5", "op without the PQLane paymaster is rejected", !!sent.error, sent.error?.message?.slice(0, 80));
}

// ---------- S6: paymaster policy ----------
{
  const s = createSigner("ml-dsa-44");
  const a = await createAccount(lane, s);
  let refusedAt = null;
  for (let i = 1; i <= 6; i++) {
    try { await a.send({ value: 0n }); } catch (e) { refusedAt = i; check("S6", "6th op in a day refused with a quota error", i === 6 && /quota/i.test(e.message), e.message.slice(0, 90)); break; }
  }
  if (refusedAt === null) check("S6", "6th op in a day refused with a quota error", false, "all 6 accepted");
  s.destroy();
}
{
  const s = createSigner("ml-dsa-44");
  const a = await createAccount(lane, s);
  const bad = await rpcTo(lane.paymasterUrl, "pm_sponsorUserOperation", [{ sender: a.address, nonce: "0x0", factory: lane.factory, factoryData: "0x", callData: "0xa9059cbb" + "00".repeat(64), maxFeePerGas: "0x3b9aca00", maxPriorityFeePerGas: "0x3b9aca00", signature: s.dummySignature }, lane.entryPoint]);
  check("S6", "call other than PQAccount.execute refused", !!bad.error, bad.error?.message?.slice(0, 80));
  const otherFactory = await rpcTo(lane.paymasterUrl, "pm_sponsorUserOperation", [{ sender: a.address, nonce: "0x0", factory: "0x000000000000000000000000000000000000dead", factoryData: "0x", callData: encodeFunctionData({ abi: parseAbi(["function execute(address,uint256)"]), functionName: "execute", args: [a.address, 0n] }), maxFeePerGas: "0x3b9aca00", maxPriorityFeePerGas: "0x3b9aca00", signature: s.dummySignature }, lane.entryPoint]);
  check("S6", "deployment through another factory refused", !!otherFactory.error, otherFactory.error?.message?.slice(0, 80));
  s.destroy();
}
const pmSigner = addrs.paymasterSigner;
const pmNonce = await chain.getTransactionCount({ address: pmSigner });
check("S6", "paymaster signer key has never sent a transaction (signing only)", pmNonce === 0, `nonce ${pmNonce}`);

// ---------- S7: faucet ----------
{
  const s = createSigner("ml-dsa-44");
  const a = await createAccount(lane, s);
  const f = await requestFaucet(lane, a.address, await solveChallenge(lane));
  const rc = await chain.waitForTransactionReceipt({ hash: f.txHash, timeout: 20_000 });
  check("S7", "first request funds the address within a block or two", rc.status === "success", f.txHash);
  try { await requestFaucet(lane, a.address, await solveChallenge(lane)); check("S7", "second request for same address refused", false, "accepted"); }
  catch (e) { check("S7", "second request for same address refused", /24 hours/.test(e.message), e.message.slice(0, 80)); }
  let ipRefused = false, granted = 1;
  const faucetLimit = lane.policy.faucetPerNetworkPerDay ?? 6;
  for (let i = 0; i < faucetLimit + 1 && !ipRefused; i++) {
    await new Promise((r) => setTimeout(r, 5500)); // stay under the faucet's request-rate limit
    const t = createAccount(lane, createSigner("ml-dsa-44"));
    try { await requestFaucet(lane, (await t).address, await solveChallenge(lane)); granted++; }
    catch (e) { ipRefused = /faucet payouts/.test(e.message); }
  }
  check("S7", "per-network limit stops further addresses at the published limit", ipRefused && granted === faucetLimit, `granted ${granted} of ${faucetLimit} before refusal`);
  const r = await fetch(lane.faucetUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: a.address }) });
  const body = await r.json();
  check("S7", "request without proof of work refused", r.status === 400 && /proof/i.test(body.error), body.error);
}

// ---------- S9: board ----------
{
  const st = await (await fetch(`${LANE}/api/status`)).json();
  const head = Number(await chain.getBlockNumber());
  check("S9", "board head within 2 blocks of the node", Math.abs(head - Number(st.head)) <= 2, `${st.head} vs ${head}`);
  check("S9", "board shows all conformance rows passing", st.conformance?.passed === st.conformance?.total && st.conformance?.total >= 14, `${st.conformance?.passed}/${st.conformance?.total}`);
  await new Promise((r) => setTimeout(r, 6000));
  const ops = await (await fetch(`${LANE}/api/ops?limit=200`)).json();
  const seen = Object.values(sizes).every((r) => ops.some((o) => o.user_op_hash === r.userOpHash && o.packed_bytes === r.packedBytes));
  check("S9", "S5 test ops appear on the board with size and gas", seen);
  for (const r of Object.values(sizes)) {
    const op = await (await fetch(`${LANE}/api/op?hash=${r.userOpHash}`)).json();
    check("S9", "explorer finds the op", op.tx_hash === r.transactionHash, r.userOpHash.slice(0, 12));
  }
}

const failed = results.filter((r) => r.pass === false);
console.log(`\n${results.filter((r) => r.pass).length} passed, ${failed.length} failed`);
process.exitCode = failed.length ? 1 : 0;
