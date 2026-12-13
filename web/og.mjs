// Render public/og.png (1200x630 social card) from the latest signatures on a
// running lane. Usage: node og.mjs [lane URL]  (needs Playwright installed)
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
const BASE = (process.argv[2] ?? "http://127.0.0.1:8717").replace(/\/$/, "");
const OUT = fileURLToPath(new URL("./public/og.png", import.meta.url));

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, bypassCSP: true })).newPage();
await page.goto(`${BASE}/terms`); // any page: gives us the site's fonts and same-origin API access
await page.evaluate(async () => {
  const PK = { "ml-dsa-44": 1312, "slh-dsa-sha2-128s": 32 };
  const sig = async (scheme) => {
    const s = await (await fetch(`/api/signature?scheme=${scheme}`)).json();
    const field = s.signature.slice(2);
    const tx = await (await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionByHash", params: [s.txHash] }) })).json();
    return { pq: field.slice(PK[scheme] * 2), tx: tx.result };
  };
  const [ml, slh] = await Promise.all([sig("ml-dsa-44"), sig("slh-dsa-sha2-128s")]);
  const t = slh.tx;
  const v = BigInt(t.v ?? t.yParity) % 2n === 0n ? "1b" : "1c";
  const ecdsa = t.r.slice(2).padStart(64, "0") + t.s.slice(2).padStart(64, "0") + v;

  document.head.insertAdjacentHTML("beforeend", `<style>
    html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #e9eef2; color: #1b2430; font-family: "Instrument Sans", system-ui, sans-serif; }
    .card { display: grid; grid-template-columns: 470px 1fr; gap: 56px; padding: 60px 64px; box-sizing: border-box; height: 630px; }
    .left { display: flex; flex-direction: column; }
    .mark { font-weight: 700; font-size: 26px; letter-spacing: -0.01em; }
    .mark span { color: #4a5866; font-weight: 500; }
    h1 { font-size: 62px; line-height: 1.02; font-weight: 700; font-stretch: 85%; letter-spacing: -0.02em; margin: 44px 0 0; }
    .sub { margin-top: auto; font-size: 21px; line-height: 1.4; color: #4a5866; }
    .bands { min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 18px; }
    .lab { display: flex; justify-content: space-between; font-size: 17px; font-weight: 600; margin-bottom: 7px; }
    .lab b { font-weight: 700; }
    .sw { display: inline-block; width: 11px; height: 11px; margin-right: 7px; vertical-align: 0; }
    canvas { display: block; }
  </style>`);
  document.body.innerHTML = `<div class="card">
    <div class="left">
      <div class="mark">PQLane <span>devnet</span></div>
      <h1>Send a <span style="white-space:nowrap">post-quantum</span> transaction on BNB Smart Chain</h1>
      <p class="sub">ML-DSA-44 and SLH-DSA signatures, checked by BSC's new precompiles. Nothing to install; devnet coins have no value.</p>
    </div>
    <div class="bands" id="bands"></div>
  </div>`;
  const W = 546, P = 4.2, cols = Math.floor(W / P);
  const bands = [
    ["ECDSA", "#8a96a3", ecdsa], ["ML-DSA-44", "#2f5dff", ml.pq], ["SLH-DSA-SHA2-128s", "#b4237a", slh.pq],
  ];
  for (const [label, color, hex] of bands) {
    const n = hex.length / 2, rows = Math.ceil(n / cols);
    const wrap = document.createElement("div");
    wrap.innerHTML = `<div class="lab"><span><i class="sw" style="background:${color}"></i>${label}</span><b>${n.toLocaleString("en-US")} bytes</b></div>`;
    const c = document.createElement("canvas");
    c.width = W; c.height = Math.ceil(rows * P);
    const g = c.getContext("2d");
    for (let i = 0; i < n; i++) {
      g.globalAlpha = 0.15 + 0.85 * (parseInt(hex.substr(i * 2, 2), 16) / 255);
      g.fillStyle = color;
      g.fillRect((i % cols) * P, Math.floor(i / cols) * P, P - 0.8, P - 0.8);
    }
    wrap.append(c);
    document.getElementById("bands").append(wrap);
  }
  await document.fonts.ready;
});
await page.screenshot({ path: OUT });
await browser.close();
console.log("wrote", OUT);
