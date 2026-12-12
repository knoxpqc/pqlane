// PQLane devnet setup: sweep well-known genesis funds into fresh keys, deploy
// EntryPoint v0.8 (canonical CREATE2 address), PQAccountFactory and
// PQLanePaymaster, fund the paymaster deposit, write addresses.json.
//
// Env: RPC (default http://127.0.0.1:8545), KEYS (path to keys.json),
//      OUT (path for addresses.json), GENESIS_HOLDER_KEY (node-deploy's
//      published init-holder key; devnet only).
// Idempotent: skips steps that are already done.
import { readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, http, parseEther, formatEther, getAddress,
  encodeDeployData, concat, keccak256, getContractAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = process.env.RPC ?? "http://127.0.0.1:8545";
const keys = JSON.parse(readFileSync(process.env.KEYS ?? (() => { throw new Error("Set KEYS to the path of keys.json"); })(), "utf8"));
const OUT = process.env.OUT ?? new URL("../data/addresses.json", import.meta.url).pathname;
const here = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(here(p), "utf8").trim();

const transport = http(RPC);
const pub = createPublicClient({ transport });
const chainId = await pub.getChainId();
const chain = { id: chainId, name: "pqlane", nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const walletFor = (key) => createWalletClient({ account: privateKeyToAccount(key), chain, transport });

async function send(wallet, tx) {
  const hash = await wallet.sendTransaction(tx);
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (r.status !== "success") throw new Error(`tx failed: ${hash}`);
  return r;
}

// 1. Sweep the published genesis holder into our keys.
const holderKey = process.env.GENESIS_HOLDER_KEY;
if (holderKey) {
  const holder = walletFor(holderKey);
  const bal = await pub.getBalance({ address: holder.account.address });
  if (bal > parseEther("1")) {
    const grants = { deployer: "10000", bundlerExecutor: "10000", bundlerUtility: "1000", soak: "10000" };
    for (const [role, amount] of Object.entries(grants)) {
      await send(holder, { to: keys[role].address, value: parseEther(amount) });
    }
    const rest = await pub.getBalance({ address: holder.account.address });
    const gasPrice = await pub.getGasPrice();
    await send(holder, { to: keys.faucet.address, value: rest - gasPrice * 21_000n, gas: 21_000n, gasPrice });
    console.error(`swept genesis holder -> faucet ${formatEther(await pub.getBalance({ address: keys.faucet.address }))} tBNB`);
  }
}

const deployer = walletFor(keys.deployer.key);

// 2. Deterministic deployment proxy (Arachnid), then EntryPoint v0.8 at its canonical address.
const CREATE2_PROXY = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const PROXY_SIGNER = "0x3fab184622dc19b6109349b94811493bf2a45362";
const PROXY_RAW_TX = "0xf8a58085174876e800830186a08080b853604580600e600039806000f350fe7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf31ba02222222222222222222222222222222222222222222222222222222222222222a02222222222222222222222222222222222222222222222222222222222222222";
if ((await pub.getBytecode({ address: CREATE2_PROXY })) === undefined) {
  await send(deployer, { to: PROXY_SIGNER, value: parseEther("0.01") });
  const hash = await pub.request({ method: "eth_sendRawTransaction", params: [PROXY_RAW_TX] });
  await pub.waitForTransactionReceipt({ hash });
  console.error("deployed CREATE2 proxy");
}

const epArtifact = JSON.parse(read("../contracts/node_modules/@account-abstraction/contracts/artifacts/EntryPoint.json"));
const EP_SALT = "0x0a59dbff790c23c976a548690c27297883cc66b4c67024f9117b0238995e35e9";
const epAddress = getContractAddress({ opcode: "CREATE2", from: CREATE2_PROXY, salt: EP_SALT, bytecode: epArtifact.bytecode });
if ((await pub.getBytecode({ address: epAddress })) === undefined) {
  await send(deployer, { to: CREATE2_PROXY, data: concat([EP_SALT, epArtifact.bytecode]), gas: 6_000_000n });
  console.error(`deployed EntryPoint at ${epAddress}`);
}
const epAbi = epArtifact.abi;
const senderCreator = await pub.readContract({ address: epAddress, abi: epAbi, functionName: "senderCreator" });

// 3. Factory and paymaster (plain CREATE from the deployer; re-used if addresses.json exists).
let prev = {};
try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch {}
const hasCode = async (a) => a && (await pub.getBytecode({ address: a })) !== undefined;

async function deploy(abiPath, binPath, args) {
  const abi = JSON.parse(read(abiPath));
  const bytecode = `0x${read(binPath)}`;
  const r = await send(deployer, { data: encodeDeployData({ abi, bytecode, args }) });
  return r.contractAddress;
}

const factory = (await hasCode(prev.factory)) ? prev.factory : await deploy(
  "../contracts/build/vendor_bnb-demo_PQAccountFactory_sol_PQAccountFactory.abi",
  "../contracts/build/vendor_bnb-demo_PQAccountFactory_sol_PQAccountFactory.bin", [epAddress]);
const paymaster = (await hasCode(prev.paymaster)) ? prev.paymaster : await deploy(
  "../contracts/build/PQLanePaymaster_sol_PQLanePaymaster.abi",
  "../contracts/build/PQLanePaymaster_sol_PQLanePaymaster.bin", [epAddress, keys.pmSigner.address, factory]);

// 4. Paymaster deposit on the EntryPoint.
const pmAbi = JSON.parse(read("../contracts/build/PQLanePaymaster_sol_PQLanePaymaster.abi"));
const deposit = await pub.readContract({ address: paymaster, abi: pmAbi, functionName: "getDeposit" });
if (deposit < parseEther("1000")) {
  await send(deployer, { to: paymaster, abi: pmAbi, data: "0xd0e30db0", value: parseEther("5000") }); // deposit()
}

const out = {
  chainId,
  entryPoint: getAddress(epAddress),
  entryPointVersion: "0.8",
  senderCreator: getAddress(senderCreator),
  factory: getAddress(factory),
  paymaster: getAddress(paymaster),
  paymasterSigner: keys.pmSigner.address,
  faucet: keys.faucet.address,
  precompiles: { "ml-dsa-44": "0x0000000000000000000000000000000000000071", "slh-dsa-sha2-128s": "0x0000000000000000000000000000000000000072" },
  deployedAtBlock: Number(await pub.getBlockNumber()),
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
console.error(`paymaster deposit ${formatEther(await pub.readContract({ address: paymaster, abi: pmAbi, functionName: "getDeposit" }))} tBNB`);
