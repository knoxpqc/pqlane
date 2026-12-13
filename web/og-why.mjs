// Render public/og-why.png (1200x630 social card for /why): dark, the three signature
// sizes drawn to scale from real devnet bytes. Usage: node og-why.mjs [lane URL]
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
const BASE = (process.argv[2] ?? "http://127.0.0.1:8717").replace(/\/$/, "");
const OUT = fileURLToPath(new URL("./public/og-why.png", import.meta.url));

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, bypassCSP: true })).newPage();
await page.goto(`${BASE}/terms`);
await page.evaluate(async () => {
  const get = async (s) => (await (await fetch(`/api/signature?scheme=${s}`)).json()).signature.slice(2);
  const [ml, slh] = await Promise.all([get("ml-dsa-44"), get("slh-dsa-sha2-128s")]);
  const bytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
  document.head.insertAdjacentHTML("beforeend", `<style>
    html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #0b0f0e; color: #c9d1cf; font-family: "Instrument Sans", system-ui, sans-serif; }
    .card { display: grid; grid-template-columns: 500px 1fr; gap: 48px; padding: 64px; box-sizing: border-box; height: 630px; }
    .left { display: flex; flex-direction: column; }
    .mark { font-weight: 700; font-size: 26px; color: #eef3f1; }
    .mark span { color: #8b9894; font-weight: 500; }
    h1 { font-size: 70px; line-height: 1.0; font-weight: 700; font-stretch: 85%; letter-spacing: -0.02em; margin: 52px 0 0; color: #eef3f1; }
    h1 b { color: #3df5b0; font-weight: 700; }
    .url { margin-top: auto; font: 500 24px "Plex Mono", monospace; color: #3df5b0; }
    .right { display: flex; flex-direction: column; justify-content: center; gap: 14px; }
    .lab { font: 500 16px "Plex Mono", monospace; color: #c9d1cf; margin-bottom: 6px; }
    canvas { display: block; }
  </style>`);
  document.body.innerHTML = `<div class="card"><div class="left"><div class="mark">PQLane <span>devnet</span></div>
    <h1>Post-quantum accounts on BSC. Live.</h1><div class="url">pqlane.xyz</div></div><div class="right" id="r"></div></div>`;
  const r = document.getElementById("r"), cols = 136, cs = 3.8;
  for (const [lab, b, rgb] of [["ECDSA  65 bytes", bytes("80".repeat(65)).map((_, i) => (i * 97) % 256), [120, 134, 130]], ["ML-DSA-44  3,732 bytes", bytes(ml), [61, 245, 176]], ["SLH-DSA  7,888 bytes", bytes(slh), [143, 184, 255]]]) {
    const d = document.createElement("div"); d.innerHTML = `<div class="lab">${lab}</div>`;
    const c = document.createElement("canvas"); const rows = Math.ceil(b.length / cols);
    c.width = cols * cs; c.height = rows * cs; const x = c.getContext("2d");
    b.forEach((v, i) => { x.fillStyle = `rgba(${rgb},${0.25 + 0.75 * v / 255})`; x.fillRect((i % cols) * cs, ((i / cols) | 0) * cs, cs - 1, cs - 1); });
    d.append(c); r.append(d);
  }
  await document.fonts.ready;
});
await page.screenshot({ path: OUT });
await browser.close();
console.log("wrote", OUT);
