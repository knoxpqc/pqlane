// Render public/og.png (1200x630 social card) from the latest signatures on a
// running lane. Usage: node og.mjs [lane URL]  (needs Playwright installed)
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
const BASE = (process.argv[2] ?? "http://127.0.0.1:8717").replace(/\/$/, "");
const LANG = process.argv[3] === "zh" ? "zh" : "en";
// The card shows the site's host from SITE_URL (e.g. SITE_URL=https://example.org); none if unset.
const HOST = (process.env.SITE_URL ?? "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
const OUT = process.env.OG_OUT ?? fileURLToPath(new URL(LANG === "zh" ? "./public/og-zh.png" : "./public/og.png", import.meta.url));

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, bypassCSP: true })).newPage();
await page.goto(`${BASE}/terms`); // any page: gives us the site's fonts and same-origin API access
await page.evaluate(async ([LANG, HOST]) => {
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
    html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #0b0e13; color: #ebe8e1; font-family: "Archivo", system-ui, sans-serif; }
    .card { position: relative; display: grid; grid-template-columns: 500px 1fr; gap: 56px; padding: 58px 64px 54px; box-sizing: border-box; height: 630px;
      background-image: linear-gradient(#1a2029 1px, transparent 1px), linear-gradient(90deg, #1a2029 1px, transparent 1px); background-size: 42px 42px; background-position: -1px -1px; }
    .card::after { content: ""; position: absolute; inset: 0; background: radial-gradient(ellipse at 30% 40%, rgba(11,14,19,0.2), #0b0e13 75%); pointer-events: none; }
    .left, .bands { position: relative; z-index: 1; }
    .left { display: flex; flex-direction: column; }
    .mark { display: flex; align-items: center; gap: 12px; font-weight: 850; font-stretch: 125%; font-size: 26px; }
    .mark span { color: #67707d; font-weight: 400; font-stretch: 100%; font-size: 18px; }
    .mark svg { width: 26px; height: 26px; }
    h1 { font-size: 52px; line-height: 0.98; font-weight: 850; font-stretch: 108%; letter-spacing: -0.02em; margin: 46px 0 0; }
    h1 em { font-style: normal; color: #ff5b1f; }
    h1.zh { font-family: "Noto Sans CJK SC", "PingFang SC", sans-serif; font-weight: 900; font-size: 58px; line-height: 1.22; letter-spacing: 0.01em; }
    .sub { margin-top: auto; font: 500 19px/1.45 "Plex Mono", monospace; color: #939aa6; }
    .sub b { color: #ebe8e1; font-weight: 500; }
    .bands { min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 20px; }
    .lab { display: flex; justify-content: space-between; font: 500 16px "Plex Mono", monospace; color: #939aa6; margin-bottom: 8px; }
    .lab b { color: #ebe8e1; font-weight: 500; }
    .sw { display: inline-block; width: 11px; height: 11px; margin-right: 9px; vertical-align: 0; }
    canvas { display: block; }
  </style>`);
  const MARK = '<svg viewBox="0 0 16 16"><g fill="#939aa6"><rect x="1" y="1" width="3" height="3"/><rect x="6.5" y="1" width="3" height="3"/><rect x="12" y="1" width="3" height="3"/><rect x="1" y="6.5" width="3" height="3"/><rect x="12" y="6.5" width="3" height="3"/><rect x="1" y="12" width="3" height="3"/><rect x="6.5" y="12" width="3" height="3"/></g><rect x="6.5" y="6.5" width="3" height="3" fill="#ff5b1f"/><rect x="12" y="12" width="3" height="3" fill="#ff5b1f"/></svg>';
  document.body.innerHTML = `<div class="card">
    <div class="left">
      <div class="mark">${MARK}PQLane <span>${LANG === "zh" ? "开发网" : "devnet"}</span></div>
      ${LANG === "zh" ? '<h1 class="zh">BNB 智能链上的<br>后量子交易。<br><em>现已上线。</em></h1>' : "<h1>Post-quantum transactions on BNB Smart Chain. <em>Live.</em></h1>"}
      <p class="sub">${HOST ? `<b>${HOST}${LANG === "zh" ? "/zh" : ""}</b><br>` : ""}ML-DSA-44 · 0x71 &nbsp; SLH-DSA · 0x72<br>${LANG === "zh" ? "开发网 tBNB 没有任何价值。" : "Devnet tBNB has no value."}</p>
    </div>
    <div class="bands" id="bands"></div>
  </div>`;
  const W = 520, P = 4.4, cols = Math.floor(W / P);
  const bands = [
    ["ECDSA", "#7b8491", ecdsa], ["ML-DSA-44", "#8fb2ff", ml.pq], ["SLH-DSA-SHA2-128s", "#c8a6ff", slh.pq],
  ];
  for (const [label, color, hex] of bands) {
    const n = hex.length / 2, rows = Math.ceil(n / cols);
    const wrap = document.createElement("div");
    wrap.innerHTML = `<div class="lab"><span><i class="sw" style="background:${color}"></i>${label}</span><b>${n.toLocaleString("en-US")} ${LANG === "zh" ? "字节" : "bytes"}</b></div>`;
    const c = document.createElement("canvas");
    c.width = W; c.height = Math.ceil(rows * P);
    const g = c.getContext("2d");
    for (let i = 0; i < n; i++) {
      g.globalAlpha = 0.18 + 0.82 * (parseInt(hex.substr(i * 2, 2), 16) / 255);
      g.fillStyle = color;
      g.fillRect((i % cols) * P, Math.floor(i / cols) * P, P - 0.8, P - 0.8);
    }
    wrap.append(c);
    document.getElementById("bands").append(wrap);
  }
  await document.fonts.ready;
}, [LANG, HOST]);
await page.screenshot({ path: OUT });
await browser.close();
console.log("wrote", OUT);
