// PQLane gateway: public RPC proxy, sponsor-only bundler proxy, paymaster
// policy + signer, faucet, indexer, status API and static site. One process,
// no framework. MIT licence.
//
// Env (see .env.example):
//   HOST, PORT                 listen address (default 127.0.0.1:8717)
//   NODE_RPC, BUNDLER_RPC      private upstreams
//   ADDRESSES                  path to addresses.json
//   KEYS                       path to keys.json (pmSigner, faucet)
//   DATA_DIR                   SQLite + conformance output
//   WEB_DIR                    static files
//   TRUST_PROXY=1              take the client IP from X-Forwarded-For (only behind our own proxy)
//   ALERT_WEBHOOK_URL          optional: POST alerts here
//   QLANE_*                    $QLANE hall of fame (mainnet, separate from the devnet): see holders.mjs
import { createServer } from "node:http";
import { createHmac, createHash, randomBytes } from "node:crypto";
import { writeFileSync, readFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import {
  createPublicClient, createWalletClient, http, parseAbi, decodeFunctionData, getAddress, isAddressEqual,
  encodeAbiParameters, keccak256, concat, toHex, pad, parseEther, formatEther, decodeEventLog, size, hexToBigInt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getUserOperationHash } from "viem/account-abstraction";
import { createHolders } from "./holders.mjs";

const env = process.env;
const HOST = env.HOST ?? "127.0.0.1";
const PORT = Number(env.PORT ?? 8717);
const NODE_RPC = env.NODE_RPC ?? "http://127.0.0.1:8545";
const BUNDLER_RPC = env.BUNDLER_RPC ?? "http://127.0.0.1:3001";
const ROOT = new URL("..", import.meta.url).pathname;
const DATA_DIR = env.DATA_DIR ?? join(ROOT, "data");
const WEB_DIR = env.WEB_DIR ?? join(ROOT, "web");
const addresses = JSON.parse(readFileSync(env.ADDRESSES ?? join(ROOT, "data/addresses.json"), "utf8"));
const keys = JSON.parse(readFileSync(env.KEYS ?? (() => { throw new Error("Set KEYS to the path of keys.json"); })(), "utf8"));
const TRUST_PROXY = env.TRUST_PROXY === "1";
// Operator-only exemption (soak tests from the server itself). Exempt sponsorships are recorded under
// day "exempt-YYYY-MM-DD", so they never count toward public quotas or the public daily gas budget.
const EXEMPT_IPS = new Set((env.QUOTA_EXEMPT_IPS ?? "").split(",").map((x) => x.trim()).filter(Boolean));

// Policy knobs
const POLICY = {
  opsPerAccountPerDay: Number(env.OPS_PER_ACCOUNT_PER_DAY ?? 5),
  opsPerIpPerDay: Number(env.OPS_PER_IP_PER_DAY ?? 30),
  maxGasPerOp: BigInt(env.MAX_GAS_PER_OP ?? 3_000_000),
  dailyGasCap: BigInt(env.DAILY_GAS_CAP ?? 300_000_000),
  maxFeePerGas: BigInt(env.MAX_FEE_PER_GAS ?? 10_000_000_000),
  sponsorshipTtl: 300,
  faucetAmount: parseEther(env.FAUCET_AMOUNT ?? "0.05"),
  faucetPerIpPerDay: Number(env.FAUCET_PER_IP_PER_DAY ?? 6),
  faucetDailyCap: Number(env.FAUCET_DAILY_CAP ?? 500),
  faucetAlarmBalance: parseEther(env.FAUCET_ALARM ?? "1000"),
  powBits: Number(env.POW_BITS ?? 18),
  paymasterAlarmDeposit: parseEther(env.PAYMASTER_ALARM ?? "500"),
};

const SCHEME_BY_ID = { 0: "ml-dsa-44", 1: "slh-dsa-sha2-128s" };
const SIG_LEN = { 0: 1312 + 2420, 1: 32 + 7856 };

mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(join(DATA_DIR, "pqlane.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sponsorships (user_op_hash TEXT PRIMARY KEY, sender TEXT, ip TEXT, max_gas INTEGER, created_at INTEGER, day TEXT);
  CREATE TABLE IF NOT EXISTS ops (user_op_hash TEXT PRIMARY KEY, sender TEXT, scheme TEXT, success INTEGER, actual_gas_used INTEGER,
    actual_gas_cost TEXT, tx_hash TEXT, block INTEGER, block_time INTEGER, sponsored INTEGER, created INTEGER,
    signature_bytes INTEGER, packed_bytes INTEGER);
  CREATE TABLE IF NOT EXISTS accounts (address TEXT PRIMARY KEY, scheme TEXT, factory TEXT, block INTEGER, tx_hash TEXT);
  CREATE TABLE IF NOT EXISTS faucet (id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT, ip TEXT, amount TEXT, tx_hash TEXT, created_at INTEGER, day TEXT);
  CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS transfers (user_op_hash TEXT PRIMARY KEY, recipient TEXT, value TEXT);
  CREATE TABLE IF NOT EXISTS events (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name));
  CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, message TEXT, created_at INTEGER, resolved_at INTEGER);
  CREATE INDEX IF NOT EXISTS ops_block ON ops(block);
  CREATE INDEX IF NOT EXISTS sp_sender_day ON sponsorships(sender, day);
  CREATE INDEX IF NOT EXISTS sp_ip_day ON sponsorships(ip, day);
`);
const EVENT_NAME = /^(nav:try|land:(section:[1-9]|try:(hero|ml|slh|end)|board:(hero|proof)|qlane-(copy|page)|cli-copy|add-network|builder-copy))$/;
const kvGet = (k) => db.prepare("SELECT v FROM kv WHERE k = ?").get(k)?.v;
const kvSet = (k, v) => db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, String(v));

const transport = http(NODE_RPC, { timeout: 30_000 });
const chain = createPublicClient({ transport });
const chainId = await chain.getChainId();
const viemChain = { id: chainId, name: "PQLane", nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, rpcUrls: { default: { http: [NODE_RPC] } } };
const pmSigner = privateKeyToAccount(keys.pmSigner.key);
const faucetWallet = createWalletClient({ account: privateKeyToAccount(keys.faucet.key), chain: viemChain, transport });

const factoryAbi = parseAbi([
  "function getAddress(uint8 algorithm, bytes32 ownerKeyHash, bytes32 salt) view returns (address)",
  "function createAccount(uint8 algorithm, bytes32 ownerKeyHash, bytes32 salt) returns (address)",
]);
const accountAbi = parseAbi(["function execute(address recipient, uint256 amount)", "function algorithm() view returns (uint8)"]);
const entryPointAbi = parseAbi([
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
  "event AccountDeployed(bytes32 indexed userOpHash, address indexed sender, address factory, address paymaster)",
  "function balanceOf(address account) view returns (uint256)",
  "function handleOps((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature)[] ops, address beneficiary)",
]);
const EXECUTE_SELECTOR = keccak256(new TextEncoder().encode("execute(address,uint256)")).slice(0, 10);
const OP_TUPLE = { type: "tuple", components: entryPointAbi.find((x) => x.name === "handleOps").inputs[0].components };

// ---------- helpers ----------
const now = () => Math.floor(Date.now() / 1000);
const today = () => new Date().toISOString().slice(0, 10);
class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
class RpcError extends Error { constructor(code, message, data) { super(message); this.code = code; this.data = data; } }

function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = req.headers["x-forwarded-for"];
    if (xff) return String(xff).split(",")[0].trim();
  }
  return req.socket.remoteAddress?.replace(/^::ffff:/, "") ?? "unknown";
}
const ipKey = (ip) => createHash("sha256").update(`pqlane:${ip}`).digest("hex").slice(0, 16); // never store raw IPs

// Token buckets: { ratePerSec, burst }
const LIMITS = { event: [1, 30], passengers: [0.2, 5], rpc: [5, 40], bundler: [2, 20], paymaster: [1, 10], faucet: [0.2, 3], api: [5, 40], static: [20, 100] };
const buckets = new Map();
function allow(ip, kind) {
  if (EXEMPT_IPS.has(ip)) return true;
  const [rate, burst] = LIMITS[kind];
  const key = `${kind}:${ip}`;
  const t = Date.now() / 1000;
  const b = buckets.get(key) ?? { tokens: burst, t };
  b.tokens = Math.min(burst, b.tokens + (t - b.t) * rate);
  b.t = t;
  if (b.tokens < 1) { buckets.set(key, b); return false; }
  b.tokens -= 1;
  buckets.set(key, b);
  return true;
}
const holders = createHolders({ db, env, HttpError, now });
const parseJson = (b) => { try { const v = JSON.parse(b); if (v && typeof v === "object") return v; } catch {} throw new HttpError(400, "Body must be a JSON object"); };

setInterval(() => { const t = Date.now() / 1000; for (const [k, b] of buckets) if (t - b.t > 600) buckets.delete(k); }, 60_000).unref();

async function readBody(req, limit) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) throw new HttpError(413, "Request body too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function upstream(url, payload) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  return res.json();
}

async function upstreamCall(url, method, params) {
  const out = await upstream(url, { jsonrpc: "2.0", id: 1, method, params });
  if (out.error) throw new RpcError(out.error.code ?? -32000, out.error.message, out.error.data);
  return out.result;
}

function send(res, status, body, headers = {}) {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": typeof body === "object" && !Buffer.isBuffer(body) ? "application/json" : "text/plain; charset=utf-8",
    "cache-control": "no-store",
    ...securityHeaders,
    ...headers,
  });
  res.end(data);
}
const securityHeaders = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

// ---------- public RPC proxy ----------
const RPC_ALLOW = new Set([
  "eth_chainId", "net_version", "web3_clientVersion", "eth_syncing", "eth_blockNumber", "eth_gasPrice",
  "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_getBlockByNumber", "eth_getBlockByHash",
  "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_getTransactionCount", "eth_getBalance",
  "eth_getCode", "eth_getStorageAt", "eth_call", "eth_estimateGas", "eth_getLogs",
]);

async function checkRpcCall(call) {
  if (!call || call.jsonrpc !== "2.0" || typeof call.method !== "string") throw new RpcError(-32600, "Invalid request");
  if (!RPC_ALLOW.has(call.method)) throw new RpcError(-32601, `Method ${call.method} is not available on the public RPC`);
  if (call.method === "eth_getLogs") {
    const f = call.params?.[0] ?? {};
    if (f.blockHash) return;
    const head = await chain.getBlockNumber();
    const tag = (v, d) => (v === undefined || v === "latest" || v === "pending" ? head : v === "earliest" ? 0n : v === "safe" || v === "finalized" ? head : BigInt(v ?? d));
    const from = tag(f.fromBlock, head), to = tag(f.toBlock, head);
    if (to - from > 5000n) throw new RpcError(-32005, "eth_getLogs range is limited to 5,000 blocks");
  }
  if (call.method === "eth_call" || call.method === "eth_estimateGas") {
    if (call.params?.[2] !== undefined && call.method === "eth_call") {
      // state overrides are fine on a devnet, but cap their size
      if (JSON.stringify(call.params[2]).length > 50_000) throw new RpcError(-32602, "State override too large");
    }
  }
}

async function handleRpc(req, res, body) {
  let payload;
  try { payload = JSON.parse(body); } catch { return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  const calls = Array.isArray(payload) ? payload : [payload];
  if (calls.length === 0 || calls.length > 20) return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch must have 1-20 calls" } });
  const results = await Promise.all(calls.map(async (call) => {
    try {
      await checkRpcCall(call);
      return await upstream(NODE_RPC, { jsonrpc: "2.0", id: call.id ?? null, method: call.method, params: call.params ?? [] });
    } catch (e) {
      return { jsonrpc: "2.0", id: call?.id ?? null, error: { code: e.code ?? -32603, message: e.message } };
    }
  }));
  send(res, 200, Array.isArray(payload) ? results : results[0]);
}

// ---------- bundler proxy (sponsor-only) ----------
const BUNDLER_ALLOW = new Set([
  "eth_sendUserOperation", "eth_estimateUserOperationGas", "eth_getUserOperationReceipt",
  "eth_getUserOperationByHash", "eth_supportedEntryPoints", "eth_chainId",
]);

async function handleBundler(req, res, body) {
  let call;
  try { call = JSON.parse(body); } catch { return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  const id = call?.id ?? null;
  try {
    if (Array.isArray(call)) throw new RpcError(-32600, "Batches are not supported on the bundler");
    if (!BUNDLER_ALLOW.has(call?.method)) throw new RpcError(-32601, `Method ${call?.method} is not available on the public bundler`);
    if (call.method === "eth_sendUserOperation" || call.method === "eth_estimateUserOperationGas") {
      const [op, ep] = call.params ?? [];
      if (!ep || !isAddressEqual(ep, addresses.entryPoint)) throw new RpcError(-32602, "Unsupported EntryPoint");
      if (call.method === "eth_sendUserOperation") {
        if (!op?.paymaster || !isAddressEqual(op.paymaster, addresses.paymaster)) {
          throw new RpcError(-32602, "This public bundler only accepts operations sponsored by the PQLane paymaster (call pm_sponsorUserOperation first)");
        }
      }
    }
    const out = await upstream(BUNDLER_RPC, { jsonrpc: "2.0", id, method: call.method, params: call.params ?? [] });
    send(res, 200, out);
  } catch (e) {
    send(res, 200, { jsonrpc: "2.0", id, error: { code: e.code ?? -32603, message: e.message } });
  }
}

// ---------- paymaster ----------
const DUMMY_PM_SIG = concat([pad("0x01", { size: 32 }), pad("0x01", { size: 32 }), "0x1b"]); // well-formed, recovers to a random address
const big = (v, name) => { try { return BigInt(v); } catch { throw new RpcError(-32602, `Bad ${name}`); } };

function paymasterData(validUntil, validAfter, signature) {
  return concat([pad(toHex(validUntil), { size: 6 }), pad(toHex(validAfter), { size: 6 }), signature]);
}

function pmHash(op, validUntil, validAfter) {
  const initCode = op.factory ? concat([op.factory, op.factoryData ?? "0x"]) : "0x";
  const accountGasLimits = concat([pad(toHex(op.verificationGasLimit), { size: 16 }), pad(toHex(op.callGasLimit), { size: 16 })]);
  const gasFees = concat([pad(toHex(op.maxPriorityFeePerGas), { size: 16 }), pad(toHex(op.maxFeePerGas), { size: 16 })]);
  const pmGas = concat([pad(toHex(op.paymasterVerificationGasLimit), { size: 16 }), pad(toHex(op.paymasterPostOpGasLimit), { size: 16 })]);
  return keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" },
      { type: "uint256" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "uint48" }, { type: "uint48" }],
    [op.sender, op.nonce, keccak256(initCode), keccak256(op.callData), accountGasLimits, pmGas,
      op.preVerificationGas, gasFees, BigInt(chainId), addresses.paymaster, validUntil, validAfter],
  ));
}

const algorithmCache = new Map();
const LOG_WINDOW = 4_000n;
async function accountScheme(sender) {
  if (algorithmCache.has(sender)) return algorithmCache.get(sender);
  const row = db.prepare("SELECT scheme FROM accounts WHERE address = ?").get(sender);
  let id;
  if (row) id = Object.entries(SCHEME_BY_ID).find(([, v]) => v === row.scheme)?.[0];
  if (id === undefined) {
    // Fallback to chain: must have been deployed by our factory
    // Scan back from the head in node-sized windows (the node caps eth_getLogs at 5,000 blocks);
    // an account the indexer hasn't seen yet was deployed seconds ago, so the first window finds it.
    const event = entryPointAbi.find((x) => x.name === "AccountDeployed");
    const floor = BigInt(addresses.deployedAtBlock);
    let found = false;
    for (let to = await chain.getBlockNumber({ cacheTime: 0 }); to >= floor && !found; to -= LOG_WINDOW) {
      const from = to - LOG_WINDOW + 1n > floor ? to - LOG_WINDOW + 1n : floor;
      const logs = await chain.getLogs({ address: addresses.entryPoint, event, args: { sender }, fromBlock: from, toBlock: to });
      found = logs.some((l) => isAddressEqual(l.args.factory, addresses.factory));
    }
    if (!found) return undefined;
    id = Number(await chain.readContract({ address: sender, abi: accountAbi, functionName: "algorithm" }));
  }
  id = Number(id);
  algorithmCache.set(sender, id);
  return id;
}

async function sponsor(rawOp, entryPoint, ip) {
  if (!entryPoint || !isAddressEqual(entryPoint, addresses.entryPoint)) throw new RpcError(-32602, "Unsupported EntryPoint");
  if (!rawOp || typeof rawOp !== "object") throw new RpcError(-32602, "Missing UserOperation");
  const op = {
    sender: getAddress(rawOp.sender),
    nonce: big(rawOp.nonce, "nonce"),
    factory: rawOp.factory ? getAddress(rawOp.factory) : undefined,
    factoryData: rawOp.factory ? rawOp.factoryData : undefined,
    callData: rawOp.callData,
    maxFeePerGas: big(rawOp.maxFeePerGas, "maxFeePerGas"),
    maxPriorityFeePerGas: big(rawOp.maxPriorityFeePerGas, "maxPriorityFeePerGas"),
    signature: rawOp.signature,
  };
  // The paymaster sets the fees: the chain's price, clamped to [1 gwei, cap]. Client fees are ignored.
  {
    const price = await chain.getGasPrice();
    const fee = price < 1_000_000_000n ? 1_000_000_000n : price > POLICY.maxFeePerGas ? POLICY.maxFeePerGas : price;
    op.maxFeePerGas = fee;
    op.maxPriorityFeePerGas = fee;
  }
  if (typeof op.callData !== "string" || op.callData.slice(0, 10).toLowerCase() !== EXECUTE_SELECTOR) {
    throw new RpcError(-32602, "Only PQAccount.execute(recipient, amount) calls are sponsored");
  }
  decodeFunctionData({ abi: accountAbi, data: op.callData }); // throws if malformed

  // Who is this account?
  let schemeId;
  const code = await chain.getCode({ address: op.sender });
  const deployed = !!code && code !== "0x";
  if (op.factory) {
    if (!isAddressEqual(op.factory, addresses.factory)) throw new RpcError(-32602, "Only the PQLane factory may deploy sponsored accounts");
    if (deployed) throw new RpcError(-32602, "Account already deployed; drop factory and factoryData");
    const { functionName, args } = decodeFunctionData({ abi: factoryAbi, data: op.factoryData });
    if (functionName !== "createAccount") throw new RpcError(-32602, "factoryData must call createAccount");
    const predicted = await chain.readContract({ address: addresses.factory, abi: factoryAbi, functionName: "getAddress", args });
    if (!isAddressEqual(predicted, op.sender)) throw new RpcError(-32602, "sender does not match the factory's predicted address");
    schemeId = Number(args[0]);
  } else {
    if (!deployed) throw new RpcError(-32602, "Account not deployed; include factory and factoryData");
    schemeId = await accountScheme(op.sender);
    if (schemeId === undefined) throw new RpcError(-32602, "Only accounts created by the PQLane factory are sponsored");
  }
  if (!(schemeId in SIG_LEN)) throw new RpcError(-32602, "Unknown PQ scheme");
  if (typeof op.signature !== "string" || size(op.signature) !== SIG_LEN[schemeId]) {
    throw new RpcError(-32602, `signature must be public key + PQ signature (${SIG_LEN[schemeId]} bytes for ${SCHEME_BY_ID[schemeId]})`);
  }

  // Quotas
  const exempt = EXEMPT_IPS.has(ip);
  const day = exempt ? `exempt-${today()}` : today();
  const recent = now() - 120;
  const accountUsed = db.prepare(`SELECT COUNT(*) n FROM sponsorships s WHERE s.sender = ? AND s.day = ?
    AND (s.created_at > ? OR EXISTS (SELECT 1 FROM ops o WHERE o.user_op_hash = s.user_op_hash))`).get(op.sender, day, recent).n;
  if (!exempt && accountUsed >= POLICY.opsPerAccountPerDay) throw new RpcError(-32010, `Daily sponsorship quota reached for this account (${POLICY.opsPerAccountPerDay} per day)`);
  const ipUsed = db.prepare(`SELECT COUNT(*) n FROM sponsorships s WHERE s.ip = ? AND s.day = ?
    AND (s.created_at > ? OR EXISTS (SELECT 1 FROM ops o WHERE o.user_op_hash = s.user_op_hash))`).get(ipKey(ip), day, recent).n;
  if (!exempt && ipUsed >= POLICY.opsPerIpPerDay) throw new RpcError(-32010, `Daily sponsorship quota reached for your network (${POLICY.opsPerIpPerDay} per day)`);
  const gasUsedToday = BigInt(db.prepare(`SELECT COALESCE(SUM(s.max_gas), 0) g FROM sponsorships s WHERE s.day = ?
    AND (s.created_at > ? OR EXISTS (SELECT 1 FROM ops o WHERE o.user_op_hash = s.user_op_hash))`).get(day, recent).g);

  // Estimate with a placeholder paymaster signature, then sign for real.
  const validUntil = now() + POLICY.sponsorshipTtl;
  const validAfter = 0;
  const estimateOp = {
    ...op,
    callGasLimit: 200_000n, verificationGasLimit: 1_500_000n, preVerificationGas: 600_000n,
    paymaster: addresses.paymaster, paymasterVerificationGasLimit: 100_000n, paymasterPostOpGasLimit: 1n,
  };
  estimateOp.paymasterData = paymasterData(validUntil, validAfter, await pmSigner.signMessage({ message: { raw: pmHash(estimateOp, validUntil, validAfter) } }));
  const hexOp = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === "bigint" ? toHex(v) : v]));
  let est;
  try {
    est = await upstreamCall(BUNDLER_RPC, "eth_estimateUserOperationGas", [hexOp(estimateOp), addresses.entryPoint]);
  } catch (e) {
    throw new RpcError(e.code ?? -32500, `Gas estimation failed: ${e.message}`, e.data);
  }
  const final = {
    ...op,
    callGasLimit: BigInt(est.callGasLimit) + 10_000n,
    verificationGasLimit: BigInt(est.verificationGasLimit) * 11n / 10n + 10_000n,
    preVerificationGas: BigInt(est.preVerificationGas) + 20_000n,
    paymaster: addresses.paymaster,
    paymasterVerificationGasLimit: BigInt(est.paymasterVerificationGasLimit ?? 60_000n) + 10_000n,
    paymasterPostOpGasLimit: 1n,
  };
  const maxGas = final.callGasLimit + final.verificationGasLimit + final.preVerificationGas + final.paymasterVerificationGasLimit;
  if (maxGas > POLICY.maxGasPerOp) throw new RpcError(-32011, `Operation needs ${maxGas} gas; the sponsorship cap is ${POLICY.maxGasPerOp}`);
  if (!exempt && gasUsedToday + maxGas > POLICY.dailyGasCap) { alert("gas-cap", "Daily sponsorship gas cap reached"); throw new RpcError(-32012, "The lane's daily sponsorship budget is used up; try again tomorrow (UTC)"); }

  final.paymasterData = paymasterData(validUntil, validAfter, await pmSigner.signMessage({ message: { raw: pmHash(final, validUntil, validAfter) } }));
  const userOpHash = getUserOperationHash({ userOperation: { ...final, signature: "0x" }, entryPointAddress: addresses.entryPoint, entryPointVersion: "0.8", chainId });
  db.prepare("INSERT OR REPLACE INTO sponsorships (user_op_hash, sender, ip, max_gas, created_at, day) VALUES (?, ?, ?, ?, ?, ?)")
    .run(userOpHash, op.sender, ipKey(ip), Number(maxGas), now(), day);

  return {
    callGasLimit: toHex(final.callGasLimit),
    verificationGasLimit: toHex(final.verificationGasLimit),
    preVerificationGas: toHex(final.preVerificationGas),
    paymaster: addresses.paymaster,
    paymasterVerificationGasLimit: toHex(final.paymasterVerificationGasLimit),
    paymasterPostOpGasLimit: toHex(final.paymasterPostOpGasLimit),
    paymasterData: final.paymasterData,
    maxFeePerGas: toHex(final.maxFeePerGas),
    maxPriorityFeePerGas: toHex(final.maxPriorityFeePerGas),
    validUntil,
    quota: { used: accountUsed + 1, limit: POLICY.opsPerAccountPerDay },
  };
}

async function handlePaymaster(req, res, body, ip) {
  let call;
  try { call = JSON.parse(body); } catch { return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  const id = call?.id ?? null;
  try {
    if (call?.method === "pm_sponsorUserOperation") {
      return send(res, 200, { jsonrpc: "2.0", id, result: await sponsor(call.params?.[0], call.params?.[1], ip) });
    }
    if (call?.method === "pm_getQuota") {
      const sender = getAddress(call.params?.[0]);
      const n = db.prepare(`SELECT COUNT(*) n FROM sponsorships s WHERE s.sender = ? AND s.day = ?
        AND (s.created_at > ? OR EXISTS (SELECT 1 FROM ops o WHERE o.user_op_hash = s.user_op_hash))`).get(sender, today(), now() - 120).n;
      return send(res, 200, { jsonrpc: "2.0", id, result: { used: n, limit: POLICY.opsPerAccountPerDay } });
    }
    throw new RpcError(-32601, "Supported methods: pm_sponsorUserOperation, pm_getQuota");
  } catch (e) {
    if (e instanceof RpcError) return send(res, 200, { jsonrpc: "2.0", id, error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } });
    console.error("paymaster internal error:", e.shortMessage ?? e.message, e.details ?? "");
    const problem = laneProblem();
    send(res, 200, { jsonrpc: "2.0", id, error: { code: -32603, message: problem
      ? `${problem}, so nothing can be sponsored right now. This isn't caused by your operation; the board shows when the lane is back.`
      : "Sponsorship failed on the server side; try again in a few seconds" } });
  }
}

// ---------- faucet ----------
const POW_SECRET = randomBytes(32);
const usedChallenges = new Map();
function newChallenge() {
  const body = `${now()}.${randomBytes(8).toString("hex")}`;
  const mac = createHmac("sha256", POW_SECRET).update(body).digest("hex").slice(0, 16);
  return `${body}.${mac}`;
}
function checkProof(challenge, nonce) {
  if (typeof challenge !== "string" || !Number.isSafeInteger(nonce) || nonce < 0) return "Missing proof of work";
  const [ts, rnd, mac] = challenge.split(".");
  const expect = createHmac("sha256", POW_SECRET).update(`${ts}.${rnd}`).digest("hex").slice(0, 16);
  if (mac !== expect) return "Invalid challenge";
  if (now() - Number(ts) > 300) return "Challenge expired";
  if (usedChallenges.has(challenge)) return "Challenge already used";
  const digest = createHash("sha256").update(`${challenge}:${nonce}`).digest();
  let zeros = 0;
  for (const b of digest) { if (b === 0) { zeros += 8; continue; } zeros += Math.clz32(b) - 24; break; }
  if (zeros < POLICY.powBits) return "Proof of work too weak";
  usedChallenges.set(challenge, now());
  return null;
}
setInterval(() => { const t = now(); for (const [c, at] of usedChallenges) if (t - at > 600) usedChallenges.delete(c); }, 60_000).unref();

let faucetChain = Promise.resolve();
async function faucet(body, ip) {
  let req;
  try { req = JSON.parse(body); } catch { throw new HttpError(400, "Send JSON: {address, challenge, nonce}"); }
  let address;
  try { address = getAddress(req.address); } catch { throw new HttpError(400, "Invalid address"); }
  const problem = laneProblem();
  if (problem) throw new HttpError(503, `${problem}, so the faucet can't pay out right now. The board shows when the lane is back.`);
  const powErr = checkProof(req.challenge, req.nonce);
  if (powErr) throw new HttpError(400, powErr);
  const day = today();
  const since = now() - 86_400;
  if (db.prepare("SELECT 1 FROM faucet WHERE address = ? AND created_at > ?").get(address, since)) throw new HttpError(429, "This address already received devnet tBNB in the last 24 hours");
  if (!EXEMPT_IPS.has(ip)) {
    const used = db.prepare("SELECT COUNT(*) n, MIN(created_at) first FROM faucet WHERE ip = ? AND created_at > ?").get(ipKey(ip), since);
    if (used.n >= POLICY.faucetPerIpPerDay) {
      const wait = Math.max(60, used.first + 86_400 - now());
      const mins = Math.ceil(wait / 60), h = Math.floor(mins / 60), m = mins % 60;
      throw new HttpError(429, `Your network has used its ${POLICY.faucetPerIpPerDay} faucet payouts for the last 24 hours; the next one frees up in ${h ? `${h} h ` : ""}${m} min. You can still create an account without tBNB: the paymaster pays for that.`);
    }
  }
  if (db.prepare("SELECT COUNT(*) n FROM faucet WHERE day = ?").get(day).n >= POLICY.faucetDailyCap) { alert("faucet-cap", "Faucet daily cap reached"); throw new HttpError(429, "The faucet's daily cap is reached; try again tomorrow (UTC)"); }
  // Reserve the slot before sending so parallel requests can't double-spend the limits.
  const info = db.prepare("INSERT INTO faucet (address, ip, amount, tx_hash, created_at, day) VALUES (?, ?, ?, NULL, ?, ?)")
    .run(address, ipKey(ip), POLICY.faucetAmount.toString(), now(), day);
  const run = faucetChain.then(async () => {
    const hash = await faucetWallet.sendTransaction({ to: address, value: POLICY.faucetAmount });
    db.prepare("UPDATE faucet SET tx_hash = ? WHERE id = ?").run(hash, info.lastInsertRowid);
    return hash;
  });
  faucetChain = run.catch(() => {});
  try {
    const hash = await run;
    return { address, amount: formatEther(POLICY.faucetAmount), txHash: hash };
  } catch (e) {
    db.prepare("DELETE FROM faucet WHERE id = ?").run(info.lastInsertRowid);
    throw new HttpError(502, "Faucet transaction failed; try again");
  }
}

// ---------- indexer ----------
const opEvent = entryPointAbi.find((x) => x.name === "UserOperationEvent");
const deployedEvent = entryPointAbi.find((x) => x.name === "AccountDeployed");
const txCache = new Map();
const executeAbi = parseAbi(["function execute(address recipient, uint256 amount)"]);

async function opDetails(txHash) {
  let ops = txCache.get(txHash);
  if (!ops) {
    const tx = await chain.getTransaction({ hash: txHash });
    try {
      ops = decodeFunctionData({ abi: entryPointAbi, data: tx.input }).args[0]
        .map((p) => ({ ...p, packedBytes: size(encodeAbiParameters([OP_TUPLE], [p])) }));
    } catch { ops = []; }
    txCache.set(txHash, ops);
    if (txCache.size > 200) txCache.delete(txCache.keys().next().value);
  }
  return ops;
}

async function indexOnce() {
  const head = await chain.getBlockNumber();
  let from = BigInt(kvGet("indexed_to") ?? addresses.deployedAtBlock);
  if (from > head) return;
  const to = head - from > 2000n ? from + 2000n : head;
  const [opLogs, depLogs] = await Promise.all([
    chain.getLogs({ address: addresses.entryPoint, event: opEvent, fromBlock: from, toBlock: to }),
    chain.getLogs({ address: addresses.entryPoint, event: deployedEvent, fromBlock: from, toBlock: to }),
  ]);
  for (const l of depLogs) {
    let scheme = null;
    try { scheme = SCHEME_BY_ID[Number(await chain.readContract({ address: l.args.sender, abi: accountAbi, functionName: "algorithm", blockNumber: l.blockNumber }))]; } catch {}
    db.prepare("INSERT OR IGNORE INTO accounts (address, scheme, factory, block, tx_hash) VALUES (?, ?, ?, ?, ?)")
      .run(getAddress(l.args.sender), scheme, getAddress(l.args.factory), Number(l.blockNumber), l.transactionHash);
  }
  const blockTimes = new Map();
  for (const l of opLogs) {
    const sender = getAddress(l.args.sender);
    if (!blockTimes.has(l.blockNumber)) blockTimes.set(l.blockNumber, Number((await chain.getBlock({ blockNumber: l.blockNumber })).timestamp));
    const ops = await opDetails(l.transactionHash);
    const p = ops.find((o) => isAddressEqual(o.sender, sender) && o.nonce === l.args.nonce);
    const acct = db.prepare("SELECT scheme FROM accounts WHERE address = ?").get(sender);
    db.prepare(`INSERT OR REPLACE INTO ops (user_op_hash, sender, scheme, success, actual_gas_used, actual_gas_cost, tx_hash, block, block_time,
      sponsored, created, signature_bytes, packed_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      l.args.userOpHash, sender, acct?.scheme ?? null, l.args.success ? 1 : 0, Number(l.args.actualGasUsed), l.args.actualGasCost.toString(),
      l.transactionHash, Number(l.blockNumber), blockTimes.get(l.blockNumber), isAddressEqual(l.args.paymaster, addresses.paymaster) ? 1 : 0,
      depLogs.some((d) => d.args.userOpHash === l.args.userOpHash) || !!(p && p.initCode && p.initCode !== "0x") ? 1 : 0,
      p ? size(p.signature) : null, p ? p.packedBytes : null);
    if (p) {
      try {
        const { args } = decodeFunctionData({ abi: executeAbi, data: p.callData });
        if (args[1] > 0n) db.prepare("INSERT OR REPLACE INTO transfers (user_op_hash, recipient, value) VALUES (?, ?, ?)").run(l.args.userOpHash, getAddress(args[0]), args[1].toString());
      } catch {}
    }
  }
  for (const l of opLogs) {
    const sender = getAddress(l.args.sender);
    const scheme = db.prepare("SELECT scheme FROM accounts WHERE address = ?").get(sender)?.scheme;
    const p = (await opDetails(l.transactionHash)).find((o) => isAddressEqual(o.sender, sender) && o.nonce === l.args.nonce);
    if (scheme && p && l.args.success) kvSet(`sig:${scheme}`, JSON.stringify({ userOpHash: l.args.userOpHash, txHash: l.transactionHash, block: Number(l.blockNumber), signature: p.signature }));
  }
  kvSet("indexed_to", to + 1n);
}

// ---------- health, alerts, conformance ----------
const health = { head: null, headTime: null, lastHeadChange: Date.now(), bundler: null, alto: null, since: null };
/** Plain-language reason the lane can't serve users right now, or null. */
function laneProblem() {
  if (!health.head) return "The gateway can't reach the devnet node";
  const idle = now() - health.headTime;
  if (idle > 60) return `The devnet hasn't produced a block for ${idle < 3600 ? `${Math.round(idle / 60)} min` : `${Math.round(idle / 3600)} h`}`;
  if (health.bundler === false) return "The bundler is down";
  return null;
}
function alert(kind, message) {
  const open = db.prepare("SELECT id FROM alerts WHERE kind = ? AND resolved_at IS NULL").get(kind);
  if (open) return;
  db.prepare("INSERT INTO alerts (kind, message, created_at) VALUES (?, ?, ?)").run(kind, message, now());
  console.error(`[alert] ${kind}: ${message}`);
  if (env.ALERT_WEBHOOK_URL) fetch(env.ALERT_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `PQLane alert: ${message}` }) }).catch(() => {});
}
function resolve(kind) {
  const r = db.prepare("UPDATE alerts SET resolved_at = ? WHERE kind = ? AND resolved_at IS NULL").run(now(), kind);
  if (r.changes && env.ALERT_WEBHOOK_URL) fetch(env.ALERT_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `PQLane resolved: ${kind}` }) }).catch(() => {});
}

async function headOnce() {
  const b = await chain.getBlock();
  // "Running since": block 1's time. Re-read when the chain goes backwards (a reset).
  if (health.since === null || (health.head !== null && b.number < health.head)) {
    const first = b.number >= 1n ? await chain.getBlock({ blockNumber: 1n }).catch(() => null) : null;
    health.since = first ? Number(first.timestamp) : null;
  }
  if (health.head !== b.number) { health.head = b.number; health.headTime = Number(b.timestamp); health.lastHeadChange = Date.now(); }
}
async function healthOnce() {
  try {
    await headOnce();
    if (Date.now() - health.lastHeadChange > 60_000) alert("stall", `No new block for ${Math.round((Date.now() - health.lastHeadChange) / 1000)} s (head ${health.head})`);
    else resolve("stall");
    resolve("node-down");
  } catch { alert("node-down", "Node RPC is not answering"); }
  try {
    const eps = await upstreamCall(BUNDLER_RPC, "eth_supportedEntryPoints", []);
    health.bundler = eps.some((e) => isAddressEqual(e, addresses.entryPoint));
    resolve("bundler-down");
  } catch { health.bundler = false; alert("bundler-down", "Bundler is not answering"); }
  try {
    const [faucetBal, pmDeposit] = await Promise.all([
      chain.getBalance({ address: keys.faucet.address }),
      chain.readContract({ address: addresses.entryPoint, abi: entryPointAbi, functionName: "balanceOf", args: [addresses.paymaster] }),
    ]);
    health.faucetBalance = faucetBal; health.paymasterDeposit = pmDeposit;
    if (faucetBal < POLICY.faucetAlarmBalance) alert("faucet-low", `Faucet balance low: ${formatEther(faucetBal)} tBNB`); else resolve("faucet-low");
    if (pmDeposit < POLICY.paymasterAlarmDeposit) alert("paymaster-low", `Paymaster deposit low: ${formatEther(pmDeposit)} tBNB`); else resolve("paymaster-low");
  } catch {}
}

function runConformance() {
  const out = join(DATA_DIR, "conformance.json");
  const p = spawn("python3", [join(ROOT, "runner/conformance.py"), "--rpc", NODE_RPC, "--vectors", join(ROOT, "vectors"), "--out", out, "--label", "scheduled"], { stdio: "ignore" });
  p.on("exit", async (code) => {
    try {
      const report = JSON.parse(readFileSync(out, "utf8"));
      // Provenance for the board: the node build (its version string carries the bsc commit) and the fork time.
      report.client = await upstreamCall(NODE_RPC, "web3_clientVersion", []).catch(() => null);
      report.fork_time = env.PTOLEMYPQ_TIME ? Number(env.PTOLEMYPQ_TIME) : null;
      writeFileSync(out, JSON.stringify(report, null, 2));
      kvSet("conformance", JSON.stringify(report));
      const hist = JSON.parse(kvGet("conformance_history") ?? "[]");
      hist.push({ t: report.checked_at, block: report.block, passed: report.passed, total: report.total });
      kvSet("conformance_history", JSON.stringify(hist.slice(-96)));
      if (report.passed !== report.total) alert("conformance", `Conformance ${report.passed}/${report.total}`); else resolve("conformance");
    } catch { alert("conformance", `Conformance runner failed (exit ${code})`); }
  });
}

// ---------- status API ----------
function statusPayload() {
  const day = today();
  const t24 = now() - 86_400;
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  return {
    chainId,
    head: health.head?.toString() ?? null,
    headTime: health.headTime,
    secondsSinceBlock: health.headTime ? now() - health.headTime : null,
    bundler: health.bundler,
    accounts: q("SELECT COUNT(*) n FROM accounts").n,
    accountsByScheme: db.prepare("SELECT scheme, COUNT(*) n FROM accounts GROUP BY scheme").all(),
    ops: q("SELECT COUNT(*) n FROM ops").n,
    ops24h: q("SELECT COUNT(*) n FROM ops WHERE block_time > ?", t24).n,
    sponsoredOps: q("SELECT COUNT(*) n FROM ops WHERE sponsored = 1").n,
    opsByScheme: db.prepare(`SELECT scheme, COUNT(*) n, ROUND(AVG(actual_gas_used)) avgGas, ROUND(AVG(signature_bytes)) avgSigBytes,
      ROUND(AVG(packed_bytes)) avgPackedBytes, SUM(success) ok FROM ops GROUP BY scheme`).all(),
    pending: q("SELECT COUNT(*) n FROM sponsorships s WHERE s.created_at > ? AND NOT EXISTS (SELECT 1 FROM ops o WHERE o.user_op_hash = s.user_op_hash)", now() - 120).n,
    faucetToday: q("SELECT COUNT(*) n FROM faucet WHERE day = ?", day).n,
    faucetBalance: health.faucetBalance !== undefined ? formatEther(health.faucetBalance) : null,
    paymasterDeposit: health.paymasterDeposit !== undefined ? formatEther(health.paymasterDeposit) : null,
    conformance: JSON.parse(kvGet("conformance") ?? "null"),
    conformanceHistory: JSON.parse(kvGet("conformance_history") ?? "[]"),
    prefork: (() => { try { return JSON.parse(readFileSync(join(ROOT, "data/prefork.json"), "utf8")); } catch { return null; } })(),
    alerts: db.prepare("SELECT kind, message, created_at FROM alerts WHERE resolved_at IS NULL").all(),
    policy: { opsPerAccountPerDay: POLICY.opsPerAccountPerDay, faucetAmount: formatEther(POLICY.faucetAmount) },
    serverTime: now(),
  };
}

const configPayload = {
  name: "PQLane devnet",
  chainId,
  currency: "tBNB",
  entryPoint: addresses.entryPoint,
  entryPointVersion: addresses.entryPointVersion,
  factory: addresses.factory,
  paymaster: addresses.paymaster,
  precompiles: addresses.precompiles,
  bep736Draft: { "ml-dsa-44": "0x0000000000000000000000000000000000000101", "slh-dsa-sha2-128s": "0x0000000000000000000000000000000000000102" },
  build: { bsc: "bnb-chain/bsc PR #3917 @ 24f83b2 + PtolemyPQ override flag", fork: "PtolemyPQ" },
  policy: { opsPerAccountPerDay: POLICY.opsPerAccountPerDay, opsPerNetworkPerDay: POLICY.opsPerIpPerDay, faucetAmount: formatEther(POLICY.faucetAmount),
    faucetPerNetworkPerDay: POLICY.faucetPerIpPerDay, powBits: POLICY.powBits },
  labels: {
    [addresses.entryPoint]: "EntryPoint v0.8", [addresses.factory]: "PQLane account factory", [addresses.paymaster]: "PQLane paymaster",
    [keys.faucet.address]: "PQLane faucet", [keys.bundlerExecutor.address]: "PQLane bundler",
  },
  // $QLANE community token on BNB Chain mainnet (not the devnet). null until QLANE_TOKEN is set at launch;
  // the site shows the token link, landing band and contract address only when this is present.
  qlane: /^0x[0-9a-fA-F]{40}$/.test(env.QLANE_TOKEN ?? "")
    ? { token: env.QLANE_TOKEN, chainId: 56, chain: "BNB Smart Chain mainnet", minBalance: env.QLANE_MIN_BALANCE || "1000" }
    : null,
};

// ---------- static ----------
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".gif": "image/gif" };
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  const zh = p === "/zh" || p.startsWith("/zh/");
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  if (p === "/" || p === "") p = "/index.html";
  else if (p === "/zh") p = "/zh/index.html";
  else if (!extname(p)) p = `${p}.html`;
  const file = normalize(join(WEB_DIR, p));
  if (!file.startsWith(WEB_DIR) || !existsSync(file) || !statSync(file).isFile()) {
    const nf = join(WEB_DIR, zh && existsSync(join(WEB_DIR, "zh/404.html")) ? "zh/404.html" : "404.html");
    return send(res, 404, existsSync(nf) ? readFileSync(nf) : "Not found", { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP });
  }
  const ext = extname(file);
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=300",
    "content-security-policy": CSP,
    ...securityHeaders,
  });
  res.end(readFileSync(file));
}

// ---------- router ----------
const server = createServer(async (req, res) => {
  const ip = clientIp(req);
  const url = new URL(req.url, "http://x");
  const path = url.pathname;
  try {
    if (req.method === "OPTIONS") return send(res, 204, "", { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" });
    const cors = { "access-control-allow-origin": "*" };
    const post = async (kind, limit, fn) => {
      if (req.method !== "POST") throw new HttpError(405, "Use POST");
      if (!allow(ip, kind)) throw new HttpError(429, "Too many requests; slow down");
      return fn(await readBody(req, limit));
    };
    if (path === "/rpc") return await post("rpc", 64 * 1024, (b) => { res.setHeader("access-control-allow-origin", "*"); return handleRpc(req, res, b); });
    if (path === "/bundler") return await post("bundler", 128 * 1024, (b) => { res.setHeader("access-control-allow-origin", "*"); return handleBundler(req, res, b); });
    if (path === "/paymaster") return await post("paymaster", 64 * 1024, (b) => { res.setHeader("access-control-allow-origin", "*"); return handlePaymaster(req, res, b, ip); });
    if (path === "/faucet/challenge") {
      if (!allow(ip, "api")) throw new HttpError(429, "Too many requests; slow down");
      return send(res, 200, { challenge: newChallenge(), bits: POLICY.powBits }, cors);
    }
    if (path === "/faucet") return await post("faucet", 4 * 1024, async (b) => send(res, 200, await faucet(b, ip), cors));
    if (path === "/api/passengers/challenge") return await post("passengers", 4 * 1024, (b) => send(res, 200, holders.challenge(parseJson(b)), cors));
    if (path === "/api/passengers/verify") return await post("passengers", 16 * 1024, async (b) => send(res, 200, await holders.verify(parseJson(b)), cors));
    if (path === "/api/event") {
      // Anonymous daily totals for the /why page (section reached, button clicks). No identifiers are stored.
      if (req.method !== "POST") throw new HttpError(405, "Use POST");
      const name = (await readBody(req, 256)).trim();
      if (allow(ip, "event") && EVENT_NAME.test(name)) db.prepare("INSERT INTO events (day, name, n) VALUES (?, ?, 1) ON CONFLICT(day, name) DO UPDATE SET n = n + 1").run(today(), name);
      return send(res, 204, "");
    }
    if (path.startsWith("/api/")) {
      if (!allow(ip, "api")) throw new HttpError(429, "Too many requests; slow down");
      if (path === "/api/config") return send(res, 200, configPayload, cors);
      if (path === "/api/passengers") return send(res, 200, holders.list(), cors);
      if (path === "/api/status") return send(res, 200, statusPayload(), cors);
      if (path === "/api/ops") {
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 50), 200);
        const sender = url.searchParams.get("sender");
        const rows = sender
          ? db.prepare("SELECT * FROM ops WHERE sender = ? ORDER BY block DESC LIMIT ?").all(getAddress(sender), limit)
          : db.prepare("SELECT * FROM ops ORDER BY block DESC LIMIT ?").all(limit);
        return send(res, 200, rows, cors);
      }
      if (path === "/api/op") {
        const h = url.searchParams.get("hash") ?? "";
        const row = db.prepare("SELECT * FROM ops WHERE user_op_hash = ? OR tx_hash = ?").get(h.toLowerCase(), h.toLowerCase());
        return row ? send(res, 200, row, cors) : send(res, 404, { error: "Not found" }, cors);
      }
      if (path === "/api/conformance") return send(res, 200, { latest: JSON.parse(kvGet("conformance") ?? "null"), history: JSON.parse(kvGet("conformance_history") ?? "[]"), prefork: statusPayload().prefork }, cors);
      if (path === "/api/signature") {
        const scheme = url.searchParams.get("scheme");
        if (!["ml-dsa-44", "slh-dsa-sha2-128s"].includes(scheme)) throw new HttpError(400, "scheme must be ml-dsa-44 or slh-dsa-sha2-128s");
        const v = kvGet(`sig:${scheme}`);
        return v ? send(res, 200, JSON.parse(v), { ...cors, "cache-control": "public, max-age=30" }) : send(res, 404, { error: "No operation for this scheme yet" }, cors);
      }
      if (path === "/api/health") {
        const problem = laneProblem();
        return send(res, 200, { ok: !problem, problem, head: health.head?.toString() ?? null, secondsSinceBlock: health.headTime ? now() - health.headTime : null, bundler: health.bundler, since: health.since }, { ...cors, "cache-control": "no-store" });
      }
      if (path === "/api/incoming") {
        let a;
        try { a = getAddress(url.searchParams.get("address") ?? ""); } catch { throw new HttpError(400, "address must be a 0x-prefixed 20-byte address"); }
        const ops = db.prepare(`SELECT t.user_op_hash, t.value, o.sender, o.block, o.tx_hash FROM transfers t JOIN ops o ON o.user_op_hash = t.user_op_hash
          WHERE t.recipient = ? AND o.success = 1 ORDER BY o.block DESC LIMIT 50`).all(a);
        const faucet = db.prepare("SELECT amount, tx_hash, created_at FROM faucet WHERE address = ? AND tx_hash IS NOT NULL ORDER BY created_at DESC LIMIT 20").all(a);
        return send(res, 200, { ops, faucet }, cors);
      }
      if (path === "/api/healthz") return send(res, health.head && health.bundler ? 200 : 503, { ok: !!(health.head && health.bundler), head: health.head?.toString() }, cors);
      throw new HttpError(404, "Unknown API path");
    }
    if (path === "/.well-known/security.txt") return serveStatic(req, res, "/security.txt");
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed");
    if (!allow(ip, "static")) throw new HttpError(429, "Too many requests; slow down");
    return serveStatic(req, res, path);
  } catch (e) {
    if (res.headersSent) return res.end();
    const status = e.status ?? 500;
    if (status === 500) console.error(e);
    send(res, status, { error: status === 500 ? "Internal error" : e.message }, { "access-control-allow-origin": "*" });
  }
});
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 30_000; // clients that block on PQ signing can stall past the 5 s default and hit a closed socket
server.listen(PORT, HOST, () => console.log(`PQLane gateway on http://${HOST}:${PORT} (chain ${chainId})`));

// background loops
const loop = (fn, ms) => { const tick = async () => { try { await fn(); } catch (e) { console.error(fn.name, e.shortMessage ?? e.message); } setTimeout(tick, ms); }; tick(); };
loop(indexOnce, 3000);
loop(healthOnce, 10_000);
loop(headOnce, 1000);
runConformance();
setInterval(runConformance, 15 * 60_000).unref();
