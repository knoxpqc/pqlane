// Language: English at /, Simplified Chinese at /zh/. Runs in <head> before the page draws.
// First visit with a Chinese-language browser goes to /zh/; after that the EN / 中文 switch decides.
(() => {
  const KEY = "pqlane:lang";
  const path = location.pathname;
  const onZh = path === "/zh" || path.startsWith("/zh/");
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch {}
  const first = (navigator.languages && navigator.languages[0]) || navigator.language || "";
  const want = saved || (/^zh\b/i.test(first) ? "zh" : null);
  if (want === "zh" && !onZh) {
    location.replace("/zh" + (path === "/" ? "/" : path) + location.search + location.hash);
    return;
  }
  if (want === "en" && onZh && saved) {
    location.replace((path.replace(/^\/zh/, "") || "/") + location.search + location.hash);
    return;
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest(".lang-switch a[data-lang]");
    if (!a) return;
    e.preventDefault();
    try { localStorage.setItem(KEY, a.dataset.lang); } catch {}
    location.href = a.getAttribute("href") + location.search + location.hash;
  });
})();
