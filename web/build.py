#!/usr/bin/env python3
"""Wrap src/*.html bodies in the shared shell. Each src file starts with
front matter lines: `title: ...`, `nav: ...`, `script: ...` (optional), then `---`."""
import pathlib, html, os
root = pathlib.Path(__file__).parent
NAV = [("why", "/why", "Why"), ("try", "/try", "Try it"), ("board", "/board", "Board"), ("explorer", "/explorer", "Explorer"), ("docs", "/docs", "Docs")]
# Absolute site origin for social-card image URLs (X needs absolute ones). Set SITE_URL when building.
SITE = os.environ.get("SITE_URL", "").rstrip("/")
DESCRIPTION = ("Send a post-quantum transaction on a BNB Smart Chain devnet: ML-DSA-44 and SLH-DSA precompiles, "
               "a bundler for their large operations and a paymaster that pays the gas. Nothing to install.")
IMAGE_ALT = "ML-DSA-44 and SLH-DSA signatures from the PQLane devnet drawn one square per byte, next to a 65-byte ECDSA signature"
SHELL = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="PQLane devnet">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:image" content="{site}/{image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{image_alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="pqlane-origin" content="{site}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/instrument-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
{styles}</head>
<body{body_class}>
<a class="visually-hidden" href="#main">Skip to content</a>
<div class="ribbon" role="note"><div class="wrap">Independent devnet. Devnet tBNB has no value and the chain may reset. Never send mainnet BNB or tokens to devnet addresses. Not affiliated with BNB Chain.</div></div>
<header class="site-head"><div class="wrap">
<a class="wordmark" href="/">PQLane <span>devnet</span></a>
<nav class="site-nav" aria-label="Main">{nav}</nav>
<div class="site-extra">
<a class="lane-status" id="lane-status" href="/board" data-state="checking"><span class="status-dot" aria-hidden="true"></span><span class="lane-status-text">Checking…</span></a>
<a class="site-source" href="https://x.com/PQLaneHQ">@PQLaneHQ</a>
<a class="site-source" href="https://github.com/knoxpqc/pqlane">Source on GitHub</a>
{cta}</div>
</div></header>
<main id="main">
{body}
</main>
<footer class="site-foot"><div class="wrap">
<div class="foot-text">
<p>PQLane runs <a href="https://github.com/bnb-chain/bsc/pull/3917">bnb-chain/bsc PR #3917</a> with the PtolemyPQ fork active; the precompiles follow the <a href="https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md">BEP-736 draft</a>. Accounts and factory are from BNB Chain's <a href="https://github.com/bnb-chain/erc4337-pqc-wallet-demo">post-quantum wallet demo</a>. Testing only, as-is, no warranty.</p>
<p id="lane-since" hidden></p>
<p>Open source: <a href="https://github.com/knoxpqc/pqlane">the lane</a>, <a href="https://github.com/knoxpqc/pqlane-devnet">the devnet setup</a> and <a href="https://github.com/knoxpqc/bsc-ptolemypq">the node patch</a>.</p>
</div>
<nav aria-label="Footer"><a href="/docs">Docs</a><a href="/board">Board</a><a href="/explorer">Explorer</a><a href="/api/status">Status JSON</a><a href="https://github.com/knoxpqc/pqlane">GitHub</a><a href="/.well-known/security.txt">Security</a><a href="/terms">Terms</a><a href="https://x.com/PQLaneHQ">@PQLaneHQ on X</a></nav>
</div></footer>
{scripts}
</body>
</html>
"""
for src in sorted((root / "src").glob("*.html")):
    head, body = src.read_text().split("\n---\n", 1)
    meta = dict(line.split(": ", 1) for line in head.strip().splitlines())
    nav = "".join(f'<a href="{href}"{" aria-current=\"page\"" if key == meta.get("nav") else ""}>{label}</a>' for key, href, label in NAV)
    scripts = "".join(f'<script type="module" src="{s.strip()}"></script>' for s in meta.get("script", "").split(",") if s.strip())
    out = SHELL.format(title=html.escape(meta["title"]), nav=nav, body=body.strip(), scripts=scripts,
                       description=html.escape(meta.get("description", DESCRIPTION)), site=SITE,
                       image=meta.get("image", "og.png"), image_alt=html.escape(meta.get("image_alt", IMAGE_ALT)),
                       body_class=f' class="{meta["theme"]}"' if meta.get("theme") else "",
                       styles="".join(f'<link rel="stylesheet" href="{s.strip()}">\n' for s in meta.get("style", "").split(",") if s.strip()),
                       cta='<a class="btn cta" href="/try" data-event="why:try:nav">Try it</a>\n' if meta.get("cta") else "")
    (root / "public" / src.name).write_text(out)
    print("built", src.name)
