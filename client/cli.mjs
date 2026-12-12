#!/usr/bin/env node
// pqlane: send a sponsored post-quantum UserOperation on the PQLane devnet.
//   pqlane try [ml-dsa-44|slh-dsa-sha2-128s] [--lane URL] [--to ADDRESS]
//   pqlane info [--lane URL]
import { readFileSync } from "node:fs";
import { formatEther, parseEther, getAddress } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet, SCHEMES } from "./pqlane.mjs";

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
let baked;
try { baked = JSON.parse(readFileSync(new URL("./lane.json", import.meta.url), "utf8")).url; } catch {}
const laneUrl = flag("lane") ?? process.env.PQLANE_URL ?? baked;
const toFlag = flag("to");
const [cmd = "try", scheme = "ml-dsa-44"] = args;

const fmtGas = (g) => g.toLocaleString("en-US");
const step = (n, text) => process.stdout.write(`${n}. ${text}… `);
const ok = (text = "done") => console.log(text);

async function info(lane) {
  console.log(`PQLane at ${laneUrl}`);
  for (const k of ["chainId", "entryPoint", "factory", "paymaster"]) console.log(`  ${k.padEnd(10)} ${lane[k]}`);
  for (const [k, v] of Object.entries(lane.precompiles)) console.log(`  ${k.padEnd(18)} ${v}`);
}

async function tryIt(lane) {
  if (!SCHEMES[scheme]) throw new Error(`Unknown scheme "${scheme}". Use ml-dsa-44 or slh-dsa-sha2-128s.`);
  console.log(`PQLane devnet (${laneUrl}). Devnet only: never send mainnet funds to these addresses.\n`);
  step(1, `Generating a ${scheme} key`);
  const signer = createSigner(scheme);
  const account = await createAccount(lane, signer);
  ok(`account ${account.address}`);

  step(2, "Getting 0.05 tBNB from the faucet");
  const faucet = await requestFaucet(lane, account.address, await solveChallenge(lane));
  await account.chain.waitForTransactionReceipt({ hash: faucet.txHash, timeout: 30_000 });
  ok(`balance ${formatEther(await account.chain.getBalance({ address: account.address }))} tBNB`);

  step(3, "Creating the account (sponsored)");
  const created = await account.send({ value: 0n });
  ok(`${created.success ? "included" : "REVERTED"}: ${fmtGas(created.actualGasUsed)} gas, ${created.packedBytes.toLocaleString("en-US")} bytes, ${created.seconds.toFixed(1)} s`);

  const to = toFlag ? getAddress(toFlag) : privateKeyToAddress(generatePrivateKey());
  step(4, `Sending 0.01 tBNB to ${to}`);
  const sent = await account.send({ to, value: parseEther("0.01") });
  ok(`${sent.success ? "included" : "REVERTED"}: ${fmtGas(sent.actualGasUsed)} gas, ${sent.packedBytes.toLocaleString("en-US")} bytes, ${sent.seconds.toFixed(1)} s`);

  console.log(`\nCreate:   ${laneUrl}/explorer?q=${created.userOpHash}`);
  console.log(`Transfer: ${laneUrl}/explorer?q=${sent.userOpHash}`);
  console.log(`Sponsored today for this account: ${sent.quota.used} of ${sent.quota.limit}`);
  signer.destroy();
}

try {
  if (!laneUrl) throw new Error("No lane URL. Pass --lane https://… or set PQLANE_URL.");
  const lane = await loadLane(laneUrl);
  if (cmd === "info") await info(lane);
  else if (cmd === "try") await tryIt(lane);
  else throw new Error(`Unknown command "${cmd}". Use: pqlane try [scheme] | pqlane info`);
} catch (e) {
  console.error(`\nError: ${e.shortMessage ?? e.message}`);
  process.exitCode = 1;
}
