// $QLANE hall of fame: a holder signs a message with their BNB Chain mainnet wallet,
// the gateway checks the signature and the wallet's $QLANE balance, and the holder
// becomes "Lane Passenger #N". Nothing here touches the devnet: the only mainnet
// calls are a balance read and a signature check, and no transaction is ever asked for.
//
// Env:
//   QLANE_TOKEN        token contract on mainnet; unset = hall of fame closed
//   QLANE_RPC          mainnet RPCs, comma-separated, tried in order
//                      (default https://bsc-dataseed.bnbchain.org,https://bsc-rpc.publicnode.com)
//   QLANE_CHAIN_ID     default 56
//   QLANE_MIN_BALANCE  whole tokens needed to join (default 1000)
//   QLANE_DOMAIN       name shown in the signed message (default: the host of SITE_URL, else "localhost")
import { randomBytes } from "node:crypto";
import { createPublicClient, http, fallback, getAddress, parseAbi, parseUnits, formatUnits, verifyMessage, size } from "viem";

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);
const NONCE_TTL = 600; // seconds a message stays signable
const NAME_MAX = 24;
/** "1234567.5" -> "1,234,567.5" */
export const groupDigits = (s) => { const [i, f] = String(s).split("."); return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? `.${f}` : ""); };

/** Normalise a display name, or throw a message the user can act on. Empty is allowed. */
export function cleanName(raw) {
  const name = String(raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name) return "";
  if ([...name].length > NAME_MAX) throw new Error(`Names can be at most ${NAME_MAX} characters`);
  if (!/^[\p{L}\p{N} _-]+$/u.test(name)) throw new Error("Names can use letters, numbers, spaces, - and _");
  return name;
}

export function signInMessage({ domain, address, name, nonce, issuedAt }) {
  return [
    `${domain}: sign to join the PQLane hall of fame as a $QLANE holder.`,
    "",
    `Address: ${address}`,
    `Name: ${name || "(none)"}`,
    `Nonce: ${nonce}`,
    `Issued: ${new Date(issuedAt * 1000).toISOString().replace(/\.\d+Z$/, "Z")}`,
    "",
    "Signing is free. It is not a transaction and moves no funds.",
  ].join("\n");
}

export function createHolders({ db, env, HttpError, now = () => Math.floor(Date.now() / 1000), client }) {
  const token = env.QLANE_TOKEN ? getAddress(env.QLANE_TOKEN) : null;
  const chainId = Number(env.QLANE_CHAIN_ID ?? 56);
  const domain = env.QLANE_DOMAIN ?? (env.SITE_URL ? new URL(env.SITE_URL).host : "localhost");
  const minWhole = env.QLANE_MIN_BALANCE || "1000";
  const rpcs = (env.QLANE_RPC || "https://bsc-dataseed.bnbchain.org,https://bsc-rpc.publicnode.com").split(",").map((u) => u.trim()).filter(Boolean);
  const mainnet = client ?? createPublicClient({
    chain: { id: chainId, name: "BNB Chain", nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 }, rpcUrls: { default: { http: rpcs } } },
    transport: fallback(rpcs.map((u) => http(u, { timeout: 10_000, retryCount: 1 }))),
  });

  db.exec(`
    CREATE TABLE IF NOT EXISTS passengers (number INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
      balance TEXT, verified_at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS passenger_nonces (nonce TEXT PRIMARY KEY, address TEXT NOT NULL, name TEXT NOT NULL, message TEXT NOT NULL,
      issued_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
  `);

  let decimals;
  const getDecimals = async () => (decimals ??= Number(await mainnet.readContract({ address: token, abi: erc20, functionName: "decimals" })));
  const closed = () => new HttpError(503, "The hall of fame opens when $QLANE launches");
  const rpcDown = () => new HttpError(502, "Couldn't reach BNB Chain to check the wallet; try again in a minute");
  const row = (p) => ({ number: p.number, name: p.name, address: p.address, verifiedAt: p.verified_at });

  return {
    list() {
      const rows = db.prepare("SELECT * FROM passengers WHERE hidden = 0 ORDER BY number LIMIT 1000").all();
      return { open: !!token, token, chainId, minBalance: minWhole, passengers: rows.map(row) };
    },

    challenge(body) {
      if (!token) throw closed();
      let address;
      try { address = getAddress(String(body.address ?? "")); } catch { throw new HttpError(400, "address must be a 0x-prefixed 20-byte address"); }
      let name;
      try { name = cleanName(body.name); } catch (e) { throw new HttpError(400, e.message); }
      const t = now();
      db.prepare("DELETE FROM passenger_nonces WHERE issued_at < ?").run(t - 86400);
      const nonce = randomBytes(12).toString("hex");
      const message = signInMessage({ domain, address, name, nonce, issuedAt: t });
      db.prepare("INSERT INTO passenger_nonces (nonce, address, name, message, issued_at) VALUES (?, ?, ?, ?, ?)").run(nonce, address, name, message, t);
      return { nonce, message, expiresIn: NONCE_TTL };
    },

    async verify(body) {
      if (!token) throw closed();
      const nonce = String(body.nonce ?? "");
      const signature = String(body.signature ?? "").trim();
      if (!/^0x[0-9a-fA-F]+$/.test(signature) || signature.length > 2 + 2 * 4096) throw new HttpError(400, "signature must be 0x-prefixed hex");
      const n = db.prepare("SELECT * FROM passenger_nonces WHERE nonce = ?").get(nonce);
      if (!n) throw new HttpError(400, "Unknown message; start again");
      if (n.used) throw new HttpError(400, "This message was already used; start again");
      if (now() - n.issued_at > NONCE_TTL) throw new HttpError(400, "This message expired after 10 minutes; start again");

      let valid;
      // An ordinary wallet (65-byte signature) is checked locally; smart-contract wallets need the chain (ERC-1271/6492).
      if (size(signature) === 65) valid = await verifyMessage({ address: n.address, message: n.message, signature }).catch(() => false);
      if (!valid) {
        try { valid = await mainnet.verifyMessage({ address: n.address, message: n.message, signature }); }
        catch (e) { if (/fetch|timeout|HTTP request failed|network|took too long/i.test(e.message)) throw rpcDown(); valid = false; }
      }
      if (!valid) throw new HttpError(400, `That signature isn't from ${n.address}. Sign the exact message with that wallet.`);

      let balance, dec;
      try { [balance, dec] = await Promise.all([mainnet.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [n.address] }), getDecimals()]); }
      catch { throw rpcDown(); }
      const needed = parseUnits(minWhole, dec);
      // Only now spend the nonce, so a holder who buys after a failed check can retry within 10 minutes.
      if (balance < needed) throw new HttpError(403, `${n.address} holds ${groupDigits(formatUnits(balance, dec))} $QLANE on BNB Chain; the hall of fame needs at least ${groupDigits(minWhole)}.`);
      const used = db.prepare("UPDATE passenger_nonces SET used = 1 WHERE nonce = ? AND used = 0").run(nonce);
      if (used.changes !== 1) throw new HttpError(400, "This message was already used; start again");

      const t = now();
      db.prepare(`INSERT INTO passengers (address, name, balance, verified_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(address) DO UPDATE SET name = CASE WHEN excluded.name = '' THEN passengers.name ELSE excluded.name END, balance = excluded.balance, verified_at = excluded.verified_at`)
        .run(n.address, n.name, balance.toString(), t);
      const p = db.prepare("SELECT * FROM passengers WHERE address = ?").get(n.address);
      return { ...row(p), hidden: !!p.hidden };
    },
  };
}
