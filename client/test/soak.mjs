// Soak test: send N sponsored operations through the lane and log one JSON line per op.
// Usage: node soak.mjs <lane URL> <ops> <slh share 0..1> <out.jsonl>
// Each account does up to 5 ops (1 create + 4 transfers), like a real user.
import { appendFileSync } from "node:fs";
import { loadLane, createSigner, createAccount } from "../pqlane.mjs";

const [url = "http://127.0.0.1:8717", total = "100", slhShare = "0.3", out = "./soak.jsonl"] = process.argv.slice(2);
const lane = await loadLane(url);
const N = Number(total);
let done = 0;
while (done < N) {
  const scheme = Math.random() < Number(slhShare) ? "slh-dsa-sha2-128s" : "ml-dsa-44";
  const signer = createSigner(scheme);
  let account;
  try { account = await createAccount(lane, signer); }
  catch (e) { appendFileSync(out, JSON.stringify({ t: Math.floor(Date.now() / 1000), pid: process.pid, scheme, ok: false, error: `createAccount: ${(e.shortMessage ?? e.message).slice(0, 200)}` }) + "\n"); done++; await new Promise((r) => setTimeout(r, 2000)); continue; }
  for (let i = 0; i < 5 && done < N; i++) {
    const t0 = Date.now();
    const row = { t: Math.floor(t0 / 1000), pid: process.pid, scheme, sender: account.address, i };
    try {
      const r = await account.send({ to: "0x000000000000000000000000000000000000dEaD", value: 0n });
      Object.assign(row, { ok: r.success, userOpHash: r.userOpHash, gas: Number(r.actualGasUsed), bytes: r.packedBytes, inclusion_s: r.seconds, total_s: (Date.now() - t0) / 1000 });
    } catch (e) {
      Object.assign(row, { ok: false, error: (e.shortMessage ?? e.message).slice(0, 300), total_s: (Date.now() - t0) / 1000 });
    }
    appendFileSync(out, JSON.stringify(row) + "\n");
    done++;
    if (!row.ok) { await new Promise((r) => setTimeout(r, 2000)); break; } // back off; next account
  }
  signer.destroy();
}
console.log(`pid ${process.pid}: ${done} ops`);
