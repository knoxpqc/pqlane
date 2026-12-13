// Docs, terms and 404: config values, copy buttons, heading anchors, scroll-spy table of contents.
import { getJson, fillOrigin, wireCopy, t, link } from "/js/common.js";

fillOrigin();
wireCopy();

const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pick = (obj, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);

// ---------- copy buttons on key-value rows ----------
document.addEventListener("click", async (e) => {
  const btn = e.target.closest(".copy-row");
  if (!btn) return;
  const text = btn.dataset.copy ?? btn.parentElement.querySelector(".ckv-v")?.textContent.trim() ?? "";
  const label = btn.dataset.label ?? (btn.dataset.label = btn.textContent);
  try { await navigator.clipboard.writeText(text); btn.textContent = t("Copied", "已复制"); btn.classList.add("done"); }
  catch { btn.textContent = t("Select and copy", "请手动选择复制"); }
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { btn.textContent = label; btn.classList.remove("done"); }, 1600);
});
for (const btn of $$(".ckv .copy-row:not([aria-label])")) {
  const dt = btn.closest("div")?.querySelector("dt");
  if (dt) btn.setAttribute("aria-label", t(`Copy ${dt.textContent}`, `复制${/^[\x21-\x7e]/.test(dt.textContent) ? " " : ""}${dt.textContent}`));
}

// ---------- heading anchors ----------
for (const h of $$(".doc h2[id], .doc h3[id]")) {
  const target = h.closest(".doc-sec")?.querySelector("h2") === h ? h.closest(".doc-sec").id : h.id;
  const a = document.createElement("a");
  a.className = "anchor";
  a.href = `#${target}`;
  a.textContent = "#";
  a.setAttribute("aria-label", t(`Link to “${h.textContent}”`, `链接到「${h.textContent}」`));
  h.append(a);
}

// ---------- table of contents: scroll-spy and mobile disclosure ----------
const toc = document.querySelector(".doc-toc");
if (toc) {
  const box = toc.querySelector("details");
  const current = toc.querySelector(".toc-current");
  const links = new Map($$("a[href^='#']", toc).map((a) => [a.getAttribute("href").slice(1), a]));
  const targets = [...links.keys()].map((id) => document.getElementById(id)).filter(Boolean);
  const narrow = matchMedia("(max-width: 960px)");
  const syncOpen = () => { box.open = !narrow.matches; };
  syncOpen();
  narrow.addEventListener("change", syncOpen);
  box.addEventListener("toggle", () => { if (!narrow.matches && !box.open) box.open = true; });
  toc.addEventListener("click", (e) => { if (e.target.closest(".toc-list a") && narrow.matches) box.open = false; });

  // keep the sticky offset in step with the sticky site header (its height varies on phones)
  const top = document.querySelector(".site-top");
  const setTop = () => document.documentElement.style.setProperty("--doc-top", `${top ? top.offsetHeight : 0}px`);
  setTop();
  if (top) new ResizeObserver(setTop).observe(top);

  let active = "";
  const mark = (id) => {
    if (id === active || !links.has(id)) return;
    active = id;
    for (const [k, a] of links) {
      if (k === id) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
    }
    const a = links.get(id);
    // a sub-section also lights its parent
    for (const p of $$(".toc-list > li", toc)) p.classList.toggle("in", p.contains(a));
    if (current) current.textContent = a.textContent;
  };
  // the section whose top most recently crossed a line ~28% down the viewport is current
  const pickCurrent = () => {
    const line = (top ? top.offsetHeight : 0) + innerHeight * 0.22;
    let id = targets[0]?.id;
    for (const t of targets) if (t.getBoundingClientRect().top <= line) id = t.id;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) id = targets[targets.length - 1].id;
    mark(id);
  };
  const io = new IntersectionObserver(pickCurrent, { threshold: [0, 1], rootMargin: "0px 0px -60% 0px" });
  targets.forEach((t) => io.observe(t));
  // the last sections are short and may never cross the line; catch the end of the page too
  addEventListener("scroll", () => { if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) pickCurrent(); }, { passive: true });
  pickCurrent();
  if (location.hash) mark(location.hash.slice(1));
}

// ---------- live values from /api/config ----------
if (document.querySelector("[data-cfg], [data-cfg-copy], [data-cfg-href], #d-chain")) {
  try {
    const cfg = await getJson("/api/config");
    const set = (id, v) => { const n = document.getElementById(id); if (n && v != null) n.textContent = v; };
    for (const n of $$("[data-cfg]")) { const v = pick(cfg, n.dataset.cfg); if (v != null) n.textContent = String(v); }
    for (const n of $$("[data-cfg-copy]")) { const v = pick(cfg, n.dataset.cfgCopy); if (v) n.dataset.copy = v; }
    for (const n of $$("[data-cfg-href]")) { const v = pick(cfg, n.dataset.cfgHref); if (v) n.href = link(`/explorer?q=${encodeURIComponent(v)}`); }
    set("d-chain", String(cfg.chainId));
    set("d-ep", cfg.entryPoint);
    set("d-factory", cfg.factory);
    set("d-pm", cfg.paymaster);
    set("d-quota", String(cfg.policy.opsPerAccountPerDay));
    set("d-faucet", cfg.policy.faucetAmount);
  } catch {
    for (const n of $$("[data-cfg]")) if (n.textContent === "…") n.textContent = t("Unavailable: see /api/config", "暂不可用：请查看 /api/config");
  }
}
