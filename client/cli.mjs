#!/usr/bin/env node
// pqlane: send a sponsored post-quantum UserOperation on the PQLane devnet.
//   pqlane try [ml-dsa-44|slh-dsa-sha2-128s] [--lane URL] [--to ADDRESS]
//   pqlane info [--lane URL]
import { readFileSync } from "node:fs";
import { formatEther, parseEther, getAddress } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { loadLane, createSigner, createAccount, solveChallenge, requestFaucet, describeError, SCHEMES } from "./pqlane.mjs";

const USAGE = `pqlane: send a sponsored post-quantum UserOperation on the PQLane devnet.

Usage:
  pqlane try [ml-dsa-44|slh-dsa-sha2-128s] [--to ADDRESS] [--lane URL]
      Make a fresh key and account, get devnet tBNB from the faucet, create the
      account (the paymaster pays) and send 0.01 tBNB. Default scheme: ml-dsa-44.
  pqlane info [--lane URL]
      Print the lane's chain ID and contract addresses.
  pqlane help
      Show this text.

The lane URL defaults to the one this package was downloaded from; PQLANE_URL
also sets it. Needs Node 20.19 or later.`;

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
let baked;
try { baked = JSON.parse(readFileSync(new URL("./lane.json", import.meta.url), "utf8")).url; } catch {}
const laneUrl = flag("lane") ?? process.env.PQLANE_URL ?? baked;
const toFlag = flag("to");
const [cmd = "try", scheme = "ml-dsa-44"] = args;
const [major, minor] = process.versions.node.split(".").map(Number);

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

  step(2, `Getting ${lane.policy.faucetAmount} tBNB from the faucet`);
  let funded = true;
  try {
    const faucet = await requestFaucet(lane, account.address, await solveChallenge(lane));
    await account.chain.waitForTransactionReceipt({ hash: faucet.txHash, timeout: 30_000 });
    ok(`balance ${formatEther(await account.chain.getBalance({ address: account.address }))} tBNB`);
  } catch (e) {
    if (e.status !== 429) throw e;
    funded = false;
    ok(`skipped\n   ${e.message}\n   Carrying on: creating the account doesn't need tBNB, but step 4 (sending) does.`);
  }

  step(3, "Creating the account (sponsored)");
  const created = await account.send({ value: 0n });
  ok(`${created.success ? "included" : "REVERTED"}: ${fmtGas(created.actualGasUsed)} gas, ${created.packedBytes.toLocaleString("en-US")} bytes, ${created.seconds.toFixed(1)} s`);

  let sent;
  if (funded) {
    const to = toFlag ? getAddress(toFlag) : privateKeyToAddress(generatePrivateKey());
    step(4, `Sending 0.01 tBNB to ${to}`);
    sent = await account.send({ to, value: parseEther("0.01") });
    ok(`${sent.success ? "included" : "REVERTED"}: ${fmtGas(sent.actualGasUsed)} gas, ${sent.packedBytes.toLocaleString("en-US")} bytes, ${sent.seconds.toFixed(1)} s`);
  } else {
    console.log("4. Sending tBNB… skipped (no faucet payout)");
  }

  console.log(`\nAccount:  ${laneUrl}/explorer?q=${account.address}`);
  console.log(`Create:   ${laneUrl}/explorer?q=${created.userOpHash}`);
  if (sent) console.log(`Transfer: ${laneUrl}/explorer?q=${sent.userOpHash}`);
  const quota = (sent ?? created).quota;
  console.log(`Sponsored today for this account: ${quota.used} of ${quota.limit}`);
  signer.destroy();
}

try {
  if (["help", "--help", "-h"].includes(cmd)) { console.log(USAGE); process.exit(0); }
  if (major < 20 || (major === 20 && minor < 19)) throw new Error(`This needs Node 20.19 or later; you have ${process.versions.node}. Install a current Node (https://nodejs.org) and run the same command again.`);
  if (!laneUrl) throw new Error("No lane URL. Pass --lane https://… or set PQLANE_URL.");
  const lane = await loadLane(laneUrl);
  if (cmd === "info") await info(lane);
  else if (cmd === "try") await tryIt(lane);
  else throw new Error(`Unknown command "${cmd}". Run "pqlane help" for usage.`);
} catch (e) {
  console.error(`\nError: ${describeError(e)}`);
  process.exitCode = 1;
}
