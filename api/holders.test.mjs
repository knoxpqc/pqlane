// node --test api/holders.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createHolders, cleanName, groupDigits } from "./holders.mjs";

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const TOKEN = "0x1111111111111111111111111111111111111111";

function setup({ token = TOKEN, balances = {}, rpcDown = false, min = "1" } = {}) {
  let t = 1_800_000_000;
  const client = {
    async readContract({ functionName, args }) {
      if (rpcDown) throw new Error("HTTP request failed");
      if (functionName === "decimals") return 18;
      return balances[args[0].toLowerCase()] ?? 0n;
    },
    async verifyMessage() { return false; }, // no smart-contract wallets in these tests
  };
  const db = new DatabaseSync(":memory:");
  const h = createHolders({ db, env: token ? { QLANE_TOKEN: token, ...(min === null ? {} : { QLANE_MIN_BALANCE: min }) } : {}, HttpError, now: () => t, client });
  return { h, db, balances, tick: (s) => (t += s) };
}
const wallet = () => privateKeyToAccount(generatePrivateKey());
const rejects = (p, status, re) => assert.rejects(p, (e) => { assert.equal(e.status, status); if (re) assert.match(e.message, re); return true; });
const throwsS = (f, status, re) => assert.throws(f, (e) => { assert.equal(e.status, status); if (re) assert.match(e.message, re); return true; });
async function join(h, acct, name = "") {
  const c = h.challenge({ address: acct.address, name });
  return h.verify({ nonce: c.nonce, signature: await acct.signMessage({ message: c.message }) });
}

test("closed until a token is configured", async () => {
  const { h } = setup({ token: null });
  assert.equal(h.list().open, false);
  throwsS(() => h.challenge({ address: wallet().address }), 503, /opens when/);
  await rejects(h.verify({ nonce: "x", signature: "0x00" }), 503);
});

test("names", () => {
  assert.equal(cleanName("  Lane   Rider_1 "), "Lane Rider_1");
  assert.equal(cleanName(""), "");
  assert.equal(cleanName("Ünïcødé 名前"), "Ünïcødé 名前");
  assert.throws(() => cleanName("x".repeat(25)), /at most 24/);
  for (const bad of ["<b>hi</b>", "a.com", "evil‮txt", "hi!", "tab\there".replace("\t", "\u0007")]) assert.throws(() => cleanName(bad), /letters, numbers/, bad);
});

test("challenge validates input and builds an exact message", () => {
  const { h } = setup();
  throwsS(() => h.challenge({ address: "0x123" }), 400, /20-byte/);
  throwsS(() => h.challenge({ address: wallet().address, name: "<script>" }), 400, /letters/);
  const a = wallet();
  const c = h.challenge({ address: a.address.toLowerCase(), name: "Rider" });
  assert.match(c.message, new RegExp(`Address: ${a.address}\\n`)); // checksummed
  assert.match(c.message, /Name: Rider\n/);
  assert.match(c.message, /It is not a transaction and moves no funds\.$/);
  assert.match(c.message, /^localhost: /); // no SITE_URL or QLANE_DOMAIN in the test env
});

test("holder joins as #1, keeps the number on re-join, next holder is #2", async () => {
  const a = wallet(), b = wallet();
  const { h } = setup({ balances: { [a.address.toLowerCase()]: 5n * 10n ** 18n, [b.address.toLowerCase()]: 10n ** 18n } });
  const p1 = await join(h, a, "First");
  assert.equal(p1.number, 1); assert.equal(p1.name, "First"); assert.equal(p1.address, a.address);
  assert.equal((await join(h, b)).number, 2);
  const again = await join(h, a, "Renamed");
  assert.equal(again.number, 1); assert.equal(again.name, "Renamed");
  assert.deepEqual(h.list().passengers.map((p) => [p.number, p.name]), [[1, "Renamed"], [2, ""]]);
  assert.equal((await join(h, a, "")).name, "Renamed", "re-joining without a name keeps the old one");
});

test("rejects a signature from another wallet, and signing a different message", async () => {
  const a = wallet(), other = wallet();
  const { h } = setup({ balances: { [a.address.toLowerCase()]: 10n ** 18n } });
  const c = h.challenge({ address: a.address });
  await rejects(h.verify({ nonce: c.nonce, signature: await other.signMessage({ message: c.message }) }), 400, /isn't from/);
  await rejects(h.verify({ nonce: c.nonce, signature: await a.signMessage({ message: c.message + " " }) }), 400, /isn't from/);
  await rejects(h.verify({ nonce: c.nonce, signature: "not hex" }), 400, /hex/);
  // the failed attempts didn't use up the message
  assert.equal((await h.verify({ nonce: c.nonce, signature: await a.signMessage({ message: c.message }) })).number, 1);
});

test("too small a balance is refused without spending the message; buying then retrying works", async () => {
  const a = wallet();
  const { h, balances } = setup({ balances: { [a.address.toLowerCase()]: 10n ** 17n } });
  const c = h.challenge({ address: a.address });
  const sig = await a.signMessage({ message: c.message });
  await rejects(h.verify({ nonce: c.nonce, signature: sig }), 403, /holds 0\.1 \$QLANE.*at least 1/);
  balances[a.address.toLowerCase()] = 10n ** 18n;
  assert.equal((await h.verify({ nonce: c.nonce, signature: sig })).number, 1);
});

test("messages can't be replayed and expire after 10 minutes", async () => {
  const a = wallet();
  const { h, tick } = setup({ balances: { [a.address.toLowerCase()]: 10n ** 18n } });
  const c = h.challenge({ address: a.address });
  const sig = await a.signMessage({ message: c.message });
  await h.verify({ nonce: c.nonce, signature: sig });
  await rejects(h.verify({ nonce: c.nonce, signature: sig }), 400, /already used/);
  const c2 = h.challenge({ address: a.address });
  tick(601);
  await rejects(h.verify({ nonce: c2.nonce, signature: await a.signMessage({ message: c2.message }) }), 400, /expired/);
  await rejects(h.verify({ nonce: "nope", signature: sig }), 400, /Unknown message/);
});

test("mainnet outage gives a retryable error and spends nothing", async () => {
  const a = wallet();
  const { h } = setup({ rpcDown: true });
  const c = h.challenge({ address: a.address });
  await rejects(h.verify({ nonce: c.nonce, signature: await a.signMessage({ message: c.message }) }), 502, /try again/);
  assert.equal(h.list().passengers.length, 0);
});

test("hidden entries leave the public list but keep their number", async () => {
  const a = wallet(), b = wallet();
  const { h, db } = setup({ balances: { [a.address.toLowerCase()]: 10n ** 18n, [b.address.toLowerCase()]: 10n ** 18n } });
  await join(h, a, "Rude"); await join(h, b, "Fine");
  db.prepare("UPDATE passengers SET hidden = 1 WHERE number = 1").run();
  assert.deepEqual(h.list().passengers.map((p) => p.number), [2]);
  const back = await join(h, a, "Nicer");
  assert.equal(back.number, 1); assert.equal(back.hidden, true); // re-joining doesn't un-hide
});

test("the default minimum is 1,000 tokens: 999.99 refused, exactly 1,000 accepted", async () => {
  const a = wallet(), b = wallet();
  const { h } = setup({ min: null, balances: { [a.address.toLowerCase()]: 99999n * 10n ** 16n, [b.address.toLowerCase()]: 1000n * 10n ** 18n } });
  assert.equal(h.list().minBalance, "1000");
  await rejects(join(h, a), 403, /holds 999\.99 \$QLANE on BNB Chain; the hall of fame needs at least 1,000\./);
  assert.equal((await join(h, b)).number, 1);
});

test("big numbers get thousands separators", () => {
  assert.equal(groupDigits("1000"), "1,000");
  assert.equal(groupDigits("1234567.891"), "1,234,567.891");
  assert.equal(groupDigits("999"), "999");
  assert.equal(groupDigits("0.5"), "0.5");
});
