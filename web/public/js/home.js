import { getJson, fmt, el, fillOrigin, wireCopy, byteField, ecdsaSignature, splitField } from "/js/common.js";

const foot = document.getElementById("field-foot");

async function field() {
  const [ml, slh] = await Promise.all(["ml-dsa-44", "slh-dsa-sha2-128s"].map((s) => getJson(`/api/signature?scheme=${s}`).catch(() => null)));
  const carrier = slh ?? ml;
  const ecdsa = carrier ? await ecdsaSignature(carrier.txHash).catch(() => null) : null;
  const bands = [];
  bands.push({ kind: "ecdsa", label: "ECDSA", hex: ecdsa ?? "0x" + "80".repeat(65), note: ecdsa ? "Signs the bundle transaction that carried them" : "What BSC accounts use today" });
  if (ml) bands.push({ kind: "ml", label: "ML-DSA-44", hex: splitField("ml-dsa-44", ml.signature).signature, note: "Plus a 1,312-byte public key in the same operation" });
  if (slh) bands.push({ kind: "slh", label: "SLH-DSA-SHA2-128s", hex: splitField("slh-dsa-sha2-128s", slh.signature).signature, note: "Plus a 32-byte public key" });
  byteField(document.getElementById("field"), bands);
  foot.replaceChildren();
  if (!ml && !slh) { foot.append("No post-quantum operation on the chain yet. ", el("a", { href: "/try" }, "Send the first one")); return; }
  foot.append("Each square is one byte, darker for a higher value. Open them in the explorer: ");
  const links = [];
  if (ml) links.push(el("a", { href: `/explorer?q=${ml.userOpHash}` }, `ML-DSA-44 operation (block ${fmt(ml.block)})`));
  if (slh) links.push(el("a", { href: `/explorer?q=${slh.userOpHash}` }, `SLH-DSA operation (block ${fmt(slh.block)})`));
  links.forEach((a, i) => foot.append(...(i ? [", ", a] : [a])));
  foot.append(".");
}
field();

async function stats() {
  try {
    const s = await getJson("/api/status");
    document.getElementById("s-head").textContent = fmt(s.head);
    document.getElementById("s-accounts").textContent = fmt(s.accounts);
    document.getElementById("s-ops").textContent = fmt(s.sponsoredOps);
    document.getElementById("s-conf").textContent = s.conformance ? `${s.conformance.passed} of ${s.conformance.total}` : "–";
  } catch {
    document.getElementById("s-head").textContent = "Offline";
  }
}
stats();
setInterval(stats, 6000);
fillOrigin();
wireCopy();
