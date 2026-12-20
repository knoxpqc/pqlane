# PQLane

A public lane for post-quantum ERC-4337 accounts on a BNB Smart Chain devnet:
a node with the PtolemyPQ precompiles (`0x71` ML-DSA-44, `0x72`
SLH-DSA-SHA2-128s), a bundler that accepts their large operations, a
sponsoring paymaster, a faucet, a conformance board and an explorer.

Independent devnet. No value, may reset, not affiliated with BNB Chain.

## Try it

The public lane's address is on [@PQLaneHQ](https://x.com/PQLaneHQ). Below, `https://<lane>` stands for it. Open `https://<lane>/try` and
click through four steps: make a key, get devnet tBNB, create the account,
send. From a terminal (Node 20.19 or later):

```bash
npx -y https://<lane>/cli/pqlane-0.1.0.tgz try ml-dsa-44
npx -y https://<lane>/cli/pqlane-0.1.0.tgz try slh-dsa-sha2-128s
```

`pqlane help` lists the options. The faucet gives each network 6 payouts a
day; creating an account is sponsored and works without one. To write your
own client, see `https://<lane>/docs`, section "Write your own client".
Live status: `https://<lane>/board`. News: [@PQLaneHQ](https://x.com/PQLaneHQ).

The rest of this file is for running your own lane.

## Layout

| Path | What |
|---|---|
| `api/server.mjs` | Gateway: public RPC proxy (allowlist, rate limits, no raw tx), sponsor-only bundler proxy, paymaster policy and signer, faucet with proof of work, indexer, status API, static site |
| `client/` | `pqlane.mjs` (browser and Node client) and `cli.mjs` (`pqlane try <scheme>`); `pack.sh` builds the tarball served at `/cli/` |
| `contracts/PQLanePaymaster.sol` | Verifying paymaster for EntryPoint v0.8; only sponsors `PQAccount.execute` and PQLane-factory deployments |
| `contracts/vendor/bnb-demo/` | `PQAccount.sol` and `PQAccountFactory.sol`, unchanged from bnb-chain/erc4337-pqc-wallet-demo (SPDX MIT) |
| `runner/conformance.py` | 14 precompile checks with in-EVM gas measurement; the gateway runs it every 15 minutes |
| `vectors/` | Valid and tampered ML-DSA-44 and SLH-DSA inputs (CIRCL v1.6.5) |
| `scripts/setup.mjs` | Sweep published devnet keys, deploy EntryPoint (canonical address), factory and paymaster |
| `web/` | Pages (`src/` + `build.py` + esbuild); `public/` is what's served. Build with `SITE_URL=https://your-lane` so social cards get an absolute image URL; `SITE_URL=https://your-lane node og.mjs` renders `public/og.png` (add `[lane URL] zh` for `og-zh.png`) from a running lane's signatures. Copy `web/security.txt.example` to `public/security.txt` with your own contact. Those three files are per deployment and not committed |
| `data/` | Public deployment data: `addresses.json`, `prefork.json` |

## Run

Running a lane requires Node 22.13+ (the gateway uses built-in SQLite), Python 3,
a PtolemyPQ node and Alto; the node and bundler setup is in
[knoxpqc/pqlane-devnet](https://github.com/knoxpqc/pqlane-devnet). The client
and CLI alone need only Node 20.19+.

```bash
cp .env.example .env            # then fill in paths; keys.json lives outside the repo
(cd contracts && npm ci && npm run compile)
(cd scripts && node setup.mjs)  # once per chain
(cd client && npm ci && ./pack.sh https://your-lane-url)
(cd web && npm ci && npm run build)
(cd api && npm ci && node server.mjs)
```

## Sponsorship flow

1. Client builds the op with a dummy signature: real public key, zero signature bytes.
2. `pm_sponsorUserOperation(op, entryPoint)`: the gateway checks policy, sets fees,
   estimates gas through the bundler, signs `paymasterData` and returns the fields.
3. Client signs EntryPoint's `userOpHash` with its PQ key and sends to `/bundler`.

Policy: 5 ops per account and 30 per network per UTC day, 3M gas per op,
300M gas per day, fees clamped to the chain price (1–10 gwei), sponsorships
valid 5 minutes. All configurable in `.env`.

## Measured (Dec 12, 2026; PR #3917 @ 24f83b2)

| | ML-DSA-44 | SLH-DSA-SHA2-128s |
|---|---|---|
| Precompile gas (in-EVM) | 10,000 | 60,000 |
| Signature field | 3,732 B | 7,888 B |
| Packed op, create / transfer | 4,576 / 4,448 B | 8,736 / 8,608 B |
| Gas, create / transfer | ~679k / ~272k | ~915k / ~508k |
| Inclusion | ~1 s | ~1 s |

SLH-DSA ops are over ERC-7562's 8,192-byte limit; Alto 0.0.21 (Pimlico) with safe
mode off accepts them without a patch.

## Licence

MIT for this directory (see `LICENSE`), except `contracts/vendor/` (MIT,
upstream) and fonts in `web/public/fonts` (SIL OFL 1.1).
