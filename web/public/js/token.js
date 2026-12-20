import { wireCopy, t, link, getJson, el, LANG, laneOrigin } from "/js/common.js";
wireCopy();

const $ = (id) => document.getElementById(id);
const root = $("tk");
const status = $("hf-status");
const say = (text, kind = "") => { status.textContent = text; status.className = `tk-status${kind === "bad" ? " error-text" : kind === "ok" ? " ok" : ""}`; };
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const isAddress = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
const group = (n) => { const [i, f] = String(n).split("."); return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? `.${f}` : ""); };
let mine = null;
let passengers = [];

/** The gateway's messages are English; show the known ones in the page language. */
function serverText(m) {
  if (LANG !== "zh" || !m) return m;
  const fixed = {
    "The hall of fame opens when $QLANE launches": "$QLANE 上线后名人堂才会开放",
    "Couldn't reach BNB Chain to check the wallet; try again in a minute": "暂时无法连接 BNB Chain 查询该钱包，请一分钟后重试",
    "address must be a 0x-prefixed 20-byte address": "地址必须是以 0x 开头的 20 字节地址",
    "Names can be at most 24 characters": "名字最多 24 个字符",
    "Names can use letters, numbers, spaces, - and _": "名字只能包含字母、数字、空格、- 和 _",
    "signature must be 0x-prefixed hex": "签名必须是以 0x 开头的十六进制字符串",
    "Unknown message; start again": "找不到这条消息，请重新开始",
    "This message was already used; start again": "这条消息已被使用，请重新开始",
    "This message expired after 10 minutes; start again": "这条消息已超过 10 分钟有效期，请重新开始",
    "Too many requests; slow down": "请求过于频繁，请稍后再试",
  };
  if (fixed[m]) return fixed[m];
  let r = /^That signature isn't from (0x[0-9a-fA-F]{40})\. Sign the exact message with that wallet\.$/.exec(m);
  if (r) return `该签名并非来自 ${r[1]}。请用这个钱包对原消息逐字签名。`;
  r = /^(0x[0-9a-fA-F]{40}) holds ([\d.,]+) \$QLANE on BNB Chain; the hall of fame needs at least ([\d.,]+)\.$/.exec(m);
  if (r) return `${r[1]} 在 BNB Chain 上持有 ${r[2]} 枚 $QLANE；加入名人堂至少需要 ${r[3]} 枚。`;
  r = /^The server answered (\d+)$/.exec(m);
  if (r) return `服务器返回 ${r[1]}`;
  return m;
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(serverText(j.error ?? `The server answered ${r.status}`)), { status: r.status });
  return j;
}

// ---------- the official contract address, from /api/config only ----------
function setLaunch(state) {
  root.dataset.launch = state;
  $("ca-state").textContent = { loading: t("Checking…", "检测中…"), pre: t("Not launched", "尚未上线"), live: t("Official", "官方地址"), error: t("Unavailable", "暂不可用") }[state];
}

function showAddress(token) {
  const hex = token.slice(2);
  const chunks = hex.match(/.{4}/g);
  const node = $("ca-addr");
  node.replaceChildren(el("span", { class: "x0" }, "0x"), ...chunks.map((c, i) => el("span", { class: i === 0 || i === chunks.length - 1 ? "edge" : "" }, c)));
  node.setAttribute("aria-label", t(`Contract address ${token}`, `合约地址 ${token}`));
  for (const n of document.querySelectorAll('[data-qlane="token"]')) n.textContent = token;
  for (const a of document.querySelectorAll('[data-qlane-href="bscscan"]')) a.href = `https://bscscan.com/token/${token}`;
  const btn = $("ca-copy");
  btn.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(token); btn.textContent = t("Copied", "已复制"); btn.classList.add("done"); }
    catch { btn.textContent = t("Select and copy", "请手动复制"); }
    setTimeout(() => { btn.textContent = t("Copy address", "复制地址"); btn.classList.remove("done"); }, 1600);
  });
}

function setMinimum(min) {
  if (min === undefined || min === null || !/^\d+(\.\d+)?$/.test(String(min))) return;
  $("hf-min").textContent = group(min);
  $("hf-min-stat").textContent = group(min);
}

// ---------- hall of fame ----------
function emptyRow(text) {
  return el("tr", {}, Object.assign(el("td", { class: "tk-empty" }, text), { colSpan: 4 }));
}

function passengerRow(p) {
  const n = String(p.number);
  const pad = n.length < 4 ? "0".repeat(4 - n.length) : "";
  const tr = el("tr", { id: `p-${p.number}` },
    el("td", {}, el("span", { class: "no" }, "#", el("i", {}, pad), n)),
    el("td", { class: p.name ? "nm" : "nm none", title: p.name || "" }, p.name || "–"),
    el("td", { class: "ad" }, el("a", { href: `https://bscscan.com/address/${p.address}`, title: p.address, rel: "noopener", "aria-label": t(`${p.address} on BscScan`, `在 BscScan 查看 ${p.address}`) }, short(p.address))),
    el("td", { class: "num col-joined" }, day(p.verifiedAt)));
  if (mine && p.number === mine.number) tr.className = "me";
  return tr;
}

function renderRows() {
  const q = $("hf-filter").value.trim().toLowerCase();
  const list = q ? passengers.filter((p) => p.address.toLowerCase().includes(q) || (p.name || "").toLowerCase().includes(q) || `#${p.number}` === q || String(p.number) === q) : passengers;
  if (!passengers.length) return $("hf-rows").replaceChildren(emptyRow(root.dataset.launch === "pre"
    ? t("The hall of fame opens when $QLANE launches.", "$QLANE 上线后名人堂才会开放。")
    : t("No passengers yet. The first one gets #1.", "还没有乘客。第一位加入者将获得 #1。")));
  if (!list.length) return $("hf-rows").replaceChildren(emptyRow(t("No passenger matches that.", "没有匹配的乘客。")));
  $("hf-rows").replaceChildren(...list.map(passengerRow));
}

async function loadPassengers(launch) {
  let data;
  try { data = await api("/api/passengers"); }
  catch (e) {
    $("hf-count").textContent = "–";
    $("hf-rows").replaceChildren(emptyRow(launch === "pre"
      ? t("The hall of fame opens when $QLANE launches.", "$QLANE 上线后名人堂才会开放。")
      : t(`Couldn't load the hall of fame: ${e.message}`, `无法加载名人堂：${e.message}`)));
    return null;
  }
  setMinimum(data.minBalance);
  passengers = Array.isArray(data.passengers) ? data.passengers : [];
  $("hf-count").textContent = passengers.length.toLocaleString("en-US");
  renderRows();
  return data;
}

async function init() {
  const config = await getJson("/api/config").catch(() => null);
  const q = config?.qlane;
  const launch = !config ? "error" : q && isAddress(q.token) ? "live" : "pre";
  if (launch === "live") { showAddress(q.token); setMinimum(q.minBalance); }
  setLaunch(launch);
  const data = await loadPassengers(launch);
  // The join form needs both an official address and an open hall of fame.
  if (launch === "live" && data && !data.open) { setLaunch("pre"); renderRows(); }
}

// ---------- joining ----------
const nameValue = () => $("hf-name").value;

async function joinWithWallet() {
  const eth = window.ethereum;
  if (!eth) {
    say(t("No browser wallet found here. Use “Sign another way”, or open this page in your wallet app's browser.", "当前浏览器中没有检测到钱包。请使用「用其他方式签名」，或在钱包 App 的内置浏览器中打开本页。"), "bad");
    openManual();
    return;
  }
  const btn = $("hf-wallet");
  btn.disabled = true;
  try {
    say(t("Asking your wallet for your address…", "正在向钱包请求地址…"));
    const [address] = await eth.request({ method: "eth_requestAccounts" });
    if (!address) throw new Error(t("Your wallet didn't share an address", "钱包没有提供地址"));
    const { message, nonce } = await api("/api/passengers/challenge", { address, name: nameValue() });
    say(t("Check the message in your wallet and sign it. It's free and moves no funds.", "请在钱包中核对消息并签名。签名免费，不会转移任何资金。"));
    const hex = "0x" + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const signature = await eth.request({ method: "personal_sign", params: [hex, address] });
    await finish(nonce, signature);
  } catch (e) {
    say(e?.code === 4001 ? t("You cancelled in your wallet. Nothing was signed or sent.", "你在钱包中取消了操作，没有签名，也没有发送任何内容。") : e.message, "bad");
  } finally {
    btn.disabled = false;
  }
}

let manualNonce = null;
function openManual() { $("hf-manual").hidden = false; $("hf-manual-open").hidden = true; }

async function getManualMessage() {
  try {
    const { message, nonce } = await api("/api/passengers/challenge", { address: $("hf-address").value.trim(), name: nameValue() });
    manualNonce = nonce;
    $("hf-message").textContent = message;
    $("hf-message-box").hidden = false;
    say(t("Sign this exact message with that address within 10 minutes, then paste the signature.", "请在 10 分钟内用该地址对这条消息逐字签名，然后粘贴签名。"));
  } catch (e) { say(e.message, "bad"); }
}

async function verifyManual() {
  if (!manualNonce) return say(t("Get the message first.", "请先获取消息。"), "bad");
  const btn = $("hf-verify");
  btn.disabled = true;
  try { await finish(manualNonce, $("hf-signature").value.trim()); } catch (e) { say(e.message, "bad"); } finally { btn.disabled = false; }
}

async function finish(nonce, signature) {
  say(t("Checking the signature and your $QLANE balance on BNB Chain…", "正在核验签名，并查询你在 BNB Chain 上的 $QLANE 余额…"));
  mine = await api("/api/passengers/verify", { nonce, signature });
  say(mine.hidden
    ? t(`Verified as Lane Passenger #${mine.number}. This entry has been hidden from the public list.`, `已验证为 Lane 乘客 #${mine.number}。该记录已从公开列表中隐藏。`)
    : t(`Welcome aboard, Lane Passenger #${mine.number}.`, `欢迎加入，Lane 乘客 #${mine.number}。`), "ok");
  await showBadge(mine);
  $("hf-filter").value = "";
  await loadPassengers("live");
  $(`p-${mine.number}`)?.scrollIntoView({ block: "nearest" });
}

// ---------- badge ----------
async function showBadge(p) {
  await Promise.all([
    document.fonts.load('860 96px "Archivo"'), document.fonts.load('600 40px "Archivo"'),
    document.fonts.load('500 40px "Plex Mono"'), document.fonts.load('400 20px "Plex Mono"'),
  ]).catch(() => {});
  const host = new URL(laneOrigin()).host;
  const c = $("hf-canvas");
  drawBadge(c.getContext("2d"), p, host);
  c.setAttribute("aria-label", t(`Lane Passenger #${p.number} badge`, `Lane 乘客 #${p.number} 徽章`));
  $("hf-badge").hidden = false;
  $("hf-download").href = c.toDataURL("image/png");
  $("hf-download").download = `lane-passenger-${p.number}.png`;
  const text = t(`I'm Lane Passenger #${p.number} in the PQLane hall of fame.`, `我是 PQLane 名人堂的 Lane 乘客 #${p.number}。`);
  const url = `${laneOrigin()}${link("/token")}#p-${p.number}`;
  $("hf-share").href = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

/** Set the font, shrinking until the text fits max px. */
function fit(ctx, text, weight, size, family, max, min = 12) {
  do { ctx.font = `${weight} ${size}px ${family}`; } while (ctx.measureText(text).width > max && --size > min);
  return size;
}

export function drawBadge(ctx, p, host) {
  const W = 1200, H = 630;
  const SANS = 'Archivo, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", system-ui, sans-serif';
  const MONO = '"Plex Mono", ui-monospace, monospace';
  const INK0 = "#0b0e13", INK1 = "#11151c", LINE = "#262d39", LINE2 = "#364050", BONE = "#ebe8e1", STEEL = "#939aa6", STEEL2 = "#67707d", SIGNAL = "#ff5b1f";
  const stretch = (s) => { if ("fontStretch" in ctx) ctx.fontStretch = s; };
  const spacing = (s) => { if ("letterSpacing" in ctx) ctx.letterSpacing = s; };
  const M = 40, S = 846, L = 88, R = S - 52; // frame margin, stub edge, left column bounds
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  // ground, frame, stub
  ctx.fillStyle = INK0; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = INK1; ctx.fillRect(S, M, W - M - S, H - 2 * M);
  ctx.strokeStyle = LINE; ctx.lineWidth = 2; ctx.strokeRect(M + 1, M + 1, W - 2 * M - 2, H - 2 * M - 2);
  ctx.fillStyle = SIGNAL; ctx.fillRect(M, M, 132, 4);
  // perforation between ticket and stub: a column of small squares
  ctx.fillStyle = LINE2;
  for (let y = M + 18; y < H - M - 10; y += 18) ctx.fillRect(S - 3, y, 6, 6);

  // wordmark: the site's 3×3 mark, then PQLane + hall of fame
  const mk = 2.1, mx = L, my = 92;
  ctx.fillStyle = STEEL;
  for (const [x, y] of [[1, 1], [6.5, 1], [12, 1], [1, 6.5], [12, 6.5], [1, 12], [6.5, 12]]) ctx.fillRect(mx + x * mk, my + y * mk, 3 * mk, 3 * mk);
  ctx.fillStyle = SIGNAL;
  for (const [x, y] of [[6.5, 6.5], [12, 12]]) ctx.fillRect(mx + x * mk, my + y * mk, 3 * mk, 3 * mk);
  stretch("expanded"); spacing("0px");
  ctx.fillStyle = BONE; ctx.font = `850 27px ${SANS}`;
  const wx = mx + 16 * mk + 14;
  ctx.fillText("PQLane", wx, my + 29);
  const ww = ctx.measureText("PQLane").width;
  stretch("normal");
  ctx.fillStyle = STEEL; ctx.font = `400 25px ${SANS}`;
  ctx.fillText(t("hall of fame", "名人堂"), wx + ww + 12, my + 29);

  // headline
  stretch("expanded"); spacing("-2px");
  ctx.fillStyle = BONE;
  const head = t("Lane Passenger", "Lane 乘客");
  fit(ctx, head, 860, 98, SANS, R - L, 40);
  ctx.fillText(head, L - 3, 262);
  spacing("0px");

  // name, then the full address
  const label = p.name || short(p.address);
  stretch("semi-expanded");
  ctx.fillStyle = BONE; fit(ctx, label, 650, 46, SANS, R - L, 20);
  ctx.fillText(label, L, 334);
  stretch("normal");
  ctx.fillStyle = STEEL; fit(ctx, p.address, 400, 22, MONO, R - L, 12);
  ctx.fillText(p.address, L, 378);

  // the address as a byte strip: one cell per byte, brightness = byte value
  const hex = p.address.slice(2).toLowerCase();
  const n = hex.length / 2, gap = 6, cw = (R - L - gap * (n - 1)) / n, cy = 418, ch = 46;
  for (let i = 0; i < n; i++) {
    const v = parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255;
    ctx.fillStyle = `rgba(255, 91, 31, ${(0.14 + v * 0.86).toFixed(3)})`;
    ctx.fillRect(L + i * (cw + gap), cy, cw, ch);
  }
  ctx.fillStyle = STEEL2; ctx.font = `400 15px ${MONO}`;
  ctx.fillText(t("address bytes", "地址字节"), L, cy + ch + 26);
  ctx.textAlign = "right"; ctx.fillText("20 B", R, cy + ch + 26); ctx.textAlign = "left";

  // footer line
  ctx.fillStyle = STEEL; ctx.font = `400 19px ${MONO}`;
  ctx.fillText(t(`Held $QLANE when joining · ${day(p.verifiedAt)}`, `加入时持有 $QLANE · ${day(p.verifiedAt)}`), L, H - M - 38);

  // stub: token, number, where it lives
  const cx = (S + W - M) / 2, sw = W - M - S - 64;
  ctx.textAlign = "center";
  stretch("expanded");
  ctx.fillStyle = BONE; ctx.font = `850 30px ${SANS}`;
  ctx.fillText("$QLANE", cx, 132);
  stretch("normal");
  ctx.fillStyle = STEEL2; ctx.font = `400 16px ${MONO}`;
  ctx.fillText(t("BNB Smart Chain", "BNB 智能链"), cx, 160);
  ctx.fillStyle = LINE2; ctx.fillRect(S + 32, 196, sw, 1);
  ctx.fillStyle = STEEL; ctx.font = `400 17px ${MONO}`;
  ctx.fillText(t("Passenger no.", "乘客编号"), cx, 272);
  const num = String(p.number);
  const size = fit(ctx, num, 500, 150, MONO, sw - 40, 40);
  const nw = ctx.measureText(num).width;
  ctx.font = `400 ${Math.round(size * 0.42)}px ${MONO}`;
  const hw = ctx.measureText("#").width + 6;
  const x0 = cx - (nw + hw) / 2;
  ctx.textAlign = "left";
  const base = 300 + size * 0.72;
  ctx.fillStyle = STEEL2; ctx.fillText("#", x0, base);
  ctx.fillStyle = SIGNAL; ctx.font = `500 ${size}px ${MONO}`; ctx.fillText(num, x0 + hw, base);
  ctx.textAlign = "center";
  ctx.fillStyle = LINE2; ctx.fillRect(S + 32, H - M - 86, sw, 1);
  const where = `${host}${link("/token")}`;
  ctx.fillStyle = STEEL; fit(ctx, where, 400, 19, MONO, sw, 11);
  ctx.fillText(where, cx, H - M - 38);
  ctx.restore();
}

$("hf-wallet").addEventListener("click", joinWithWallet);
$("hf-manual-open").addEventListener("click", openManual);
$("hf-get").addEventListener("click", getManualMessage);
$("hf-verify").addEventListener("click", verifyManual);
$("hf-filter").addEventListener("input", renderRows);
init();
