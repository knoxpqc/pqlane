#!/usr/bin/env python3
"""Wrap src/*.html bodies in the shared shell. Each src file starts with
front matter lines: `title: ...`, `nav: ...`, `script: ...` (optional), then `---`."""
import pathlib, html
root = pathlib.Path(__file__).parent
NAV = [("try", "/try", "Try it"), ("board", "/board", "Board"), ("explorer", "/explorer", "Explorer"), ("docs", "/docs", "Docs")]
SHELL = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="PQLane is an independent BNB Smart Chain devnet with post-quantum signature precompiles, a sponsoring paymaster and a bundler that accepts ML-DSA-44 and SLH-DSA operations.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/instrument-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<a class="visually-hidden" href="#main">Skip to content</a>
<div class="ribbon" role="note"><div class="wrap">Independent devnet. Coins have no value and the chain may reset. Never send mainnet BNB or tokens to PQLane addresses. Not affiliated with BNB Chain.</div></div>
<header class="site-head"><div class="wrap">
<a class="wordmark" href="/">PQLane <span>devnet</span></a>
<nav class="site-nav" aria-label="Main">{nav}</nav>
</div></header>
<main id="main">
{body}
</main>
<footer class="site-foot"><div class="wrap">
<p>PQLane runs bnb-chain/bsc PR #3917 with the PtolemyPQ fork active. Testing only, as-is, no warranty.</p>
<nav aria-label="Footer"><a href="/docs">Docs</a><a href="/terms">Terms</a><a href="/.well-known/security.txt">Security</a><a href="/api/status">Status JSON</a></nav>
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
    out = SHELL.format(title=html.escape(meta["title"]), nav=nav, body=body.strip(), scripts=scripts)
    (root / "public" / src.name).write_text(out)
    print("built", src.name)
