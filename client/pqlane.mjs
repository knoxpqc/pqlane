// PQLane client: create a post-quantum ERC-4337 account and send sponsored
// UserOperations on the PQLane devnet. Works in Node 20.19+ and in browsers
// (bundled). MIT licence.
//
// Flow per operation:
//   1. build the op (factory data on first use) with a dummy PQ signature
//      that carries the real public key, so gas estimation runs the precompile
//   2. ask the PQLane paymaster to sponsor it (it estimates gas and signs)
//   3. sign EntryPoint's userOpHash with the PQ key
//   4. send to the bundler and wait for the receipt
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex, concat, createPublicClient, encodeAbiParameters, encodeFunctionData, getAddress, hexToBytes,
  http, keccak256, parseAbi, parseAbiParameters, size, toHex,
} from "viem";
import { getUserOperationHash, toPackedUserOperation } from "viem/account-abstraction";

export const SCHEMES = {
  "ml-dsa-44": { id: 0, impl: ml_dsa44, publicKeyBytes: 1312, signatureBytes: 2420 },
  "slh-dsa-sha2-128s": { id: 1, impl: slh_dsa_sha2_128s, publicKeyBytes: 32, signatureBytes: 7856 },
};

const factoryAbi = parseAbi([
  "function getAddress(uint8 algorithm, bytes32 ownerKeyHash, bytes32 salt) view returns (address)",
  "function createAccount(uint8 algorithm, bytes32 ownerKeyHash, bytes32 salt) returns (address)",
]);
const accountAbi = parseAbi(["function execute(address recipient, uint256 amount)"]);
const packedOpType = parseAbiParameters(
  "(address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature)",
);
/** ABI-encoded size of the packed op: the figure ERC-7562's 8,192-byte limit applies to. */
export const packedSize = (op) => size(encodeAbiParameters(packedOpType, [toPackedUserOperation(op)]));
const entryPointAbi = parseAbi(["function getNonce(address sender, uint192 key) view returns (uint256)"]);

/** Error for when the lane itself is down or mid-reset, as opposed to a problem with the caller's request. */
export class LaneUnavailableError extends Error {}

/** Check the lane is producing blocks and its bundler is up. Throws LaneUnavailableError if not. */
export async function checkLane(base) {
  let h;
  try { h = await (await fetch(`${base}/api/health`, { cache: "no-store" })).json(); } catch { h = null; }
  if (!h) throw new LaneUnavailableError(`Can't reach PQLane at ${base}. Check the address and your connection, or try again in a few minutes.`);
  if (!h.ok) throw new LaneUnavailableError(`PQLane isn't working right now: ${h.problem[0].toLowerCase()}${h.problem.slice(1)}. This isn't something you did. The board at ${base}/board shows when it's back.`);
  return h;
}

/** Fetch the lane's addresses and endpoints from its /api/config, after checking the lane is up. */
export async function loadLane(baseUrl, { check = true } = {}) {
  const base = baseUrl.replace(/\/$/, "");
  if (check) await checkLane(base);
  const res = await fetch(`${base}/api/config`);
  if (!res.ok) throw new Error(`PQLane config: HTTP ${res.status}`);
  const cfg = await res.json();
  return {
    ...cfg,
    base,
    rpcUrl: `${base}/rpc`,
    bundlerUrl: `${base}/bundler`,
    paymasterUrl: `${base}/paymaster`,
    faucetUrl: `${base}/faucet`,
  };
}

/** Generate a fresh PQ key pair. The secret key never leaves this object. */
export function createSigner(scheme, keys) {
  const s = SCHEMES[scheme];
  if (!s) throw new Error(`Unknown scheme ${scheme}; use ml-dsa-44 or slh-dsa-sha2-128s.`);
  const { publicKey, secretKey } = keys ?? s.impl.keygen();
  const publicKeyHex = bytesToHex(publicKey);
  return {
    scheme,
    id: s.id,
    publicKeyHex,
    ownerKeyHash: keccak256(publicKeyHex),
    /** Signature field with the real public key and an all-zero signature, for gas estimation. */
    dummySignature: concat([publicKeyHex, toHex(new Uint8Array(s.signatureBytes))]),
    sign(userOpHash) {
      return concat([publicKeyHex, bytesToHex(s.impl.sign(hexToBytes(userOpHash), secretKey))]);
    },
    exportSecret() { return bytesToHex(secretKey); },
    destroy() { secretKey.fill(0); },
  };
}

async function jsonRpc(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`${method}: HTTP ${res.status} ${text.slice(0, 200)}`); }
  if (body.error) {
    const err = new Error(`${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
    err.code = body.error.code;
    err.data = body.error.data;
    throw err;
  }
  return body.result;
}

const hexify = (op) => Object.fromEntries(Object.entries(op).map(([k, v]) => [k, typeof v === "bigint" ? toHex(v) : v]));
const bigints = ["nonce", "callGasLimit", "verificationGasLimit", "preVerificationGas", "maxFeePerGas",
  "maxPriorityFeePerGas", "paymasterVerificationGasLimit", "paymasterPostOpGasLimit"];
const unhex = (op) => Object.fromEntries(Object.entries(op).map(([k, v]) => [k, bigints.includes(k) && v != null ? BigInt(v) : v]));

/** A PQ account bound to one signer. `salt` defaults to 0 so the same key always maps to the same address. */
export async function createAccount(lane, signer, { salt = toHex(0n, { size: 32 }) } = {}) {
  const chain = createPublicClient({ transport: http(lane.rpcUrl) });
  const factoryArgs = [signer.id, signer.ownerKeyHash, salt];
  let address;
  try {
    address = getAddress(await chain.readContract({
      address: lane.factory, abi: factoryAbi, functionName: "getAddress", args: factoryArgs,
    }));
  } catch (e) {
    if (e.name === "ContractFunctionExecutionError" || e.name === "ContractFunctionZeroDataError") {
      throw new LaneUnavailableError(`PQLane's account factory isn't answering on the current chain, which usually means the devnet is being reset. This isn't something you did; try again in a few minutes${lane.base ? ` or check ${lane.base}/board` : ""}.`);
    }
    throw e;
  }

  async function isDeployed() {
    const code = await chain.getCode({ address });
    return !!code && code !== "0x";
  }

  /** Build, sponsor, sign and send one execute(recipient, amount) operation. */
  async function send({ to, value = 0n, onStatus = () => {} }) {
    const deployed = await isDeployed();
    const [nonce, gasPrice] = await Promise.all([
      chain.readContract({ address: lane.entryPoint, abi: entryPointAbi, functionName: "getNonce", args: [address, 0n] }),
      chain.getGasPrice(),
    ]);
    const draft = {
      sender: address,
      nonce,
      ...(deployed ? {} : {
        factory: lane.factory,
        factoryData: encodeFunctionData({ abi: factoryAbi, functionName: "createAccount", args: factoryArgs }),
      }),
      callData: encodeFunctionData({ abi: accountAbi, functionName: "execute", args: [getAddress(to ?? address), value] }),
      maxFeePerGas: gasPrice,
      maxPriorityFeePerGas: gasPrice,
      signature: signer.dummySignature,
    };

    onStatus("sponsoring");
    const { validUntil, quota, ...sponsored } = unhex(await jsonRpc(lane.paymasterUrl, "pm_sponsorUserOperation", [hexify(draft), lane.entryPoint]));
    const op = { ...draft, ...sponsored };

    onStatus("signing");
    await new Promise((r) => setTimeout(r, 40)); // let a browser paint the status before the (synchronous) PQ signing
    const userOpHash = getUserOperationHash({
      userOperation: op, entryPointAddress: lane.entryPoint, entryPointVersion: "0.8", chainId: lane.chainId,
    });
    op.signature = signer.sign(userOpHash);

    onStatus("sending");
    const sentHash = await jsonRpc(lane.bundlerUrl, "eth_sendUserOperation", [hexify(op), lane.entryPoint]);
    if (sentHash.toLowerCase() !== userOpHash.toLowerCase()) throw new Error("Bundler returned an unexpected userOpHash");

    onStatus("waiting");
    const started = Date.now();
    for (;;) {
      const receipt = await jsonRpc(lane.bundlerUrl, "eth_getUserOperationReceipt", [userOpHash]);
      if (receipt) {
        return {
          userOpHash,
          success: receipt.success,
          transactionHash: receipt.receipt.transactionHash,
          blockNumber: Number(receipt.receipt.blockNumber),
          actualGasUsed: BigInt(receipt.actualGasUsed),
          created: !deployed,
          packedBytes: packedSize(op),
          signatureBytes: size(op.signature),
          signature: op.signature,
          seconds: (Date.now() - started) / 1000,
          quota,
        };
      }
      if (Date.now() - started > 90_000) throw new Error(`Timed out waiting for ${userOpHash}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  return { address, isDeployed, send, chain };
}

/** Ask the faucet for devnet tBNB. `proof` is the proof-of-work answer from solveChallenge. */
export async function requestFaucet(lane, address, proof) {
  const res = await fetch(lane.faucetUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address, ...proof }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error ?? `Faucet: HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

/** Fetch a faucet challenge and solve it (find a nonce whose sha256 has `bits` leading zero bits). */
export async function solveChallenge(lane, { onProgress } = {}) {
  const res = await fetch(`${lane.faucetUrl}/challenge`);
  if (!res.ok) throw new Error(`Faucet challenge: HTTP ${res.status}`);
  const { challenge, bits } = await res.json();
  const enc = new TextEncoder();
  for (let nonce = 0; ; nonce++) {
    const digest = sha256(enc.encode(`${challenge}:${nonce}`));
    let zeros = 0;
    for (const b of digest) {
      if (b === 0) { zeros += 8; continue; }
      zeros += Math.clz32(b) - 24;
      break;
    }
    if (zeros >= bits) return { challenge, nonce };
    if (onProgress && nonce % 20_000 === 19_999) { onProgress(nonce + 1, 2 ** bits); await new Promise((r) => setTimeout(r, 0)); }
  }
}

/** A short, readable message for any error from this client (viem errors carry long debugging dumps). */
export function describeError(e) {
  const msg = e?.shortMessage ?? e?.message ?? String(e);
  return msg.split("\n")[0].slice(0, 400);
}
