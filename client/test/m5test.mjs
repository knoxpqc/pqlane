import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet } from "../pqlane.mjs";
import { createPublicClient, http, parseEther, formatEther } from "viem";
const lane = await loadLane("http://127.0.0.1:8717");
const signer = createSigner("ml-dsa-44");
const acct = await createAccount(lane, signer);
let t = Date.now(); const proof = await solveChallenge(lane); console.log("pow ms", Date.now() - t);
const f = await requestFaucet(lane, acct.address, proof); console.log("faucet", f);
const pub = createPublicClient({ transport: http(lane.rpcUrl) });
await pub.waitForTransactionReceipt({ hash: f.txHash });
console.log("balance", formatEther(await pub.getBalance({ address: acct.address })));
try { await requestFaucet(lane, acct.address, await solveChallenge(lane)); console.log("FAIL: second request allowed"); } catch (e) { console.log("second request refused:", e.message); }
try { await requestFaucet(lane, acct.address, proof); } catch (e) { console.log("reused proof refused:", e.message); }
const r = await acct.send({ to: "0x000000000000000000000000000000000000bEEF", value: parseEther("0.01") });
console.log("create+send 0.01:", r.success, "recipient", formatEther(await pub.getBalance({ address: "0x000000000000000000000000000000000000bEEF" })));
for (let i = 0; i < 5; i++) {
  try { const x = await acct.send({ to: "0x000000000000000000000000000000000000bEEF", value: 1n }); console.log("op", i + 2, x.success, "quota", JSON.stringify(x.quota)); }
  catch (e) { console.log("op", i + 2, "refused:", e.message); }
}
