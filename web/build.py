#!/usr/bin/env python3
"""Wrap src/*.html bodies in the shared shell. Each src file starts with
front matter lines: `title: ...`, `nav: ...`, `script: ...` (optional), then `---`."""
import pathlib, html, os, re
root = pathlib.Path(__file__).parent
NAV = [("board", "/board", "Board"), ("explorer", "/explorer", "Explorer"), ("docs", "/docs", "Docs"), ("token", "/token", "$QLANE")]
# Absolute site origin for social-card image URLs (X needs absolute ones). Set SITE_URL when building.
SITE = os.environ.get("SITE_URL", "").rstrip("/")
# The lane's X account, without the @. Set X_HANDLE when building; unset = no X links, and the
# pages say "our X account" instead.
X_HANDLE = os.environ.get("X_HANDLE", "").strip().lstrip("@")
assert re.fullmatch(r"[A-Za-z0-9_]{0,15}", X_HANDLE), "X_HANDLE is not a valid X handle"
X_URL = f"https://x.com/{X_HANDLE}"
DESCRIPTION = ("Send a post-quantum transaction on a BNB Smart Chain devnet: ML-DSA-44 and SLH-DSA precompiles, "
               "a bundler for their large operations and a paymaster that pays the gas. Nothing to install.")
IMAGE_ALT = "ML-DSA-44 and SLH-DSA signatures from the PQLane devnet drawn one square per byte, next to a 65-byte ECDSA signature"
MARK = ('<svg class="wordmark-mark" viewBox="0 0 16 16" aria-hidden="true">'
        '<g fill="#939aa6"><rect x="1" y="1" width="3" height="3"/><rect x="6.5" y="1" width="3" height="3"/><rect x="12" y="1" width="3" height="3"/>'
        '<rect x="1" y="6.5" width="3" height="3"/><rect x="12" y="6.5" width="3" height="3"/><rect x="1" y="12" width="3" height="3"/>'
        '<rect x="6.5" y="12" width="3" height="3"/></g><rect x="6.5" y="6.5" width="3" height="3" fill="#ff5b1f"/>'
        '<rect x="12" y="12" width="3" height="3" fill="#ff5b1f"/></svg>')
SHELL = """<!doctype html>
<html lang="{lang_attr}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b0e13">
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
<meta property="og:locale" content="{og_locale}">
<link rel="alternate" hreflang="en" href="{site}{en_path}">
<link rel="alternate" hreflang="zh-CN" href="{site}{zh_path}">
<link rel="alternate" hreflang="x-default" href="{site}{en_path}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<script src="/js/lang.js"></script>
<link rel="preload" href="/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
{styles}</head>
<body{body_class}>
<a class="visually-hidden" href="#main">Skip to content</a>
<div class="ribbon" role="note"><div class="wrap">Independent devnet. Devnet tBNB has no value and the chain may reset. Never send mainnet BNB or tokens to devnet addresses. Not affiliated with BNB Chain.</div></div>
<div class="site-top">
<header class="site-head"><div class="wrap">
<a class="wordmark" href="/" aria-label="PQLane devnet, home">{mark}PQLane <span>devnet</span></a>
<nav class="site-nav" aria-label="Main"><a class="nav-try" href="/try"{try_current}>Try it</a>{nav}</nav>
<div class="site-extra">
<a class="lane-status" id="lane-status" href="/board" data-state="checking"><span class="status-dot" aria-hidden="true"></span><span class="lane-status-text">Checking…</span></a>
%X_HEAD%<a class="site-source" href="https://github.com/knoxpqc/pqlane">GitHub</a>
<div class="lang-switch" role="group" aria-label="Language / 语言">{lang_switch}</div>
<a class="btn" href="/try"{try_current} data-event="nav:try">Try it</a>
</div>
</div></header>
<div class="tape" id="tape" aria-label="Latest operations on the devnet"><div class="tape-head"><span class="label">Block</span><b class="num" id="tape-block">…</b></div><div class="tape-track"><div class="tape-run" id="tape-run"><span class="tape-empty">Loading the latest operations…</span></div></div></div>
</div>
<main id="main">
{body}
</main>
<footer class="site-foot">
<div class="wrap foot-grid">
<div class="foot-brand">
<a class="wordmark" href="/">{mark}PQLane <span>devnet</span></a>
<p>A public BNB Smart Chain devnet with the post-quantum signature precompiles from <a href="https://github.com/bnb-chain/bsc/pull/3917">bnb-chain/bsc PR #3917</a> switched on, plus the bundler, paymaster and faucet to use them. Precompiles follow the <a href="https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md">BEP-736 draft</a>; accounts come from BNB Chain's <a href="https://github.com/bnb-chain/erc4337-pqc-wallet-demo">post-quantum wallet demo</a>.</p>
<p id="lane-since" hidden></p>
</div>
<div class="foot-col"><h2>Use it</h2><ul><li><a href="/try">Try it</a></li><li><a href="/board">Board</a></li><li><a href="/explorer">Explorer</a></li><li><a href="/docs">Docs</a></li><li><a href="/api/status">Status JSON</a></li></ul></div>
<div class="foot-col"><h2>Source</h2><ul><li><a href="https://github.com/knoxpqc/pqlane">The lane</a></li><li><a href="https://github.com/knoxpqc/pqlane-devnet">Devnet setup</a></li><li><a href="https://github.com/knoxpqc/bsc-ptolemypq">Node patch</a></li></ul></div>
<div class="foot-col"><h2>Project</h2><ul>%X_FOOT%<li><a href="/.well-known/security.txt">Security</a></li><li><a href="/terms">Terms and privacy</a></li><li><a href="/token">$QLANE (community token)</a></li></ul></div>
</div>
<div class="wrap foot-base"><p>Testing only. Provided as-is, with no warranty.</p><p>Not affiliated with BNB Chain.</p></div>
</footer>
{scripts}
</body>
</html>
"""
# Simplified Chinese shell: exact replacements applied to the English shell.
SHELL_ZH = [
    ('<meta property="og:site_name" content="PQLane devnet">', '<meta property="og:site_name" content="PQLane 开发网">'),
    ('>Skip to content<', '>跳到正文<'),
    ('Independent devnet. Devnet tBNB has no value and the chain may reset. Never send mainnet BNB or tokens to devnet addresses. Not affiliated with BNB Chain.',
     '独立开发网。开发网 tBNB 没有任何价值，链可能随时重置。切勿向开发网地址发送主网 BNB 或任何代币。本项目与 BNB Chain 官方无关。'),
    ('aria-label="PQLane devnet, home"', 'aria-label="PQLane 开发网首页"'),
    ('PQLane <span>devnet</span>', 'PQLane <span>开发网</span>'),
    ('aria-label="Main"', 'aria-label="主导航"'),
    ('>Try it<', '>立即体验<'),
    ('>Board<', '>看板<'), ('>Explorer<', '>浏览器<'), ('>Docs<', '>文档<'),
    ('>Checking…<', '>检测中…<'),
    ('aria-label="Latest operations on the devnet"', 'aria-label="开发网最新操作"'),
    ('<span class="label">Block</span>', '<span class="label">区块</span>'),
    ('>Loading the latest operations…<', '>正在加载最新操作…<'),
    ('A public BNB Smart Chain devnet with the post-quantum signature precompiles from <a href="https://github.com/bnb-chain/bsc/pull/3917">bnb-chain/bsc PR #3917</a> switched on, plus the bundler, paymaster and faucet to use them. Precompiles follow the <a href="https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md">BEP-736 draft</a>; accounts come from BNB Chain\'s <a href="https://github.com/bnb-chain/erc4337-pqc-wallet-demo">post-quantum wallet demo</a>.',
     '一个公开的 BNB 智能链（BSC）开发网，已启用 <a href="https://github.com/bnb-chain/bsc/pull/3917">bnb-chain/bsc PR #3917</a> 中的后量子签名预编译合约，并提供配套的打包器（Bundler）、代付合约（Paymaster）和水龙头。预编译合约遵循 <a href="https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md">BEP-736 草案</a>；账户合约来自 BNB Chain 的<a href="https://github.com/bnb-chain/erc4337-pqc-wallet-demo">后量子钱包演示</a>。'),
    ('<h2>Use it</h2>', '<h2>使用</h2>'), ('>Status JSON<', '>状态 JSON<'),
    ('<h2>Source</h2>', '<h2>源代码</h2>'), ('>The lane<', '>PQLane 服务<'), ('>Devnet setup<', '>开发网部署<'), ('>Node patch<', '>节点补丁<'),
    ('<h2>Project</h2>', '<h2>项目</h2>'), ('>$QLANE (community token)<', '>$QLANE（社区代币）<'), ('>Security<', '>安全<'), ('>Terms and privacy<', '>条款与隐私<'),
    ('<p>Testing only. Provided as-is, with no warranty.</p><p>Not affiliated with BNB Chain.</p>', '<p>仅供测试。按原样提供，不作任何保证。</p><p>与 BNB Chain 官方无关。</p>'),
]
PAGES = ("try", "board", "explorer", "docs", "terms", "token")
ZH_LINK = re.compile(r'href="/(?=(?:' + "|".join(PAGES) + r')?(?:[?#"]))')
def page_path(name):
    return "/" if name == "index" else f"/{name}"

def render(src, lang):
    head, body = src.read_text().split("\n---\n", 1)
    meta = dict(line.split(": ", 1) for line in head.strip().splitlines())
    name = src.stem
    en_path, zh_path = page_path(name), ("/zh/" if name == "index" else f"/zh/{name}")
    NAV_ZH = {"board": "看板", "explorer": "浏览器", "docs": "文档", "token": "$QLANE"}
    nav = "".join(f'<a href="{href}"{" aria-current=\"page\"" if key == meta.get("nav") else ""}>{NAV_ZH[key] if lang == "zh" else label}</a>' for key, href, label in NAV)
    scripts = "".join(f'<script type="module" src="{s.strip()}"></script>' for s in ["/js/common.js", *meta.get("script", "").split(",")] if s.strip())
    switch = (f'<a href="{en_path}" hreflang="en" lang="en" data-lang="en"{" aria-current=\"true\"" if lang == "en" else ""}>EN</a>'
              f'<a href="{zh_path}" hreflang="zh-CN" lang="zh-CN" data-lang="zh"{" aria-current=\"true\"" if lang == "zh" else ""}>中文</a>')
    shell = SHELL
    if lang == "zh":
        for a, b in SHELL_ZH:
            assert a in shell, a[:50]
            shell = shell.replace(a, b)
    out = shell.format(title=html.escape(meta["title"]), nav=nav, body=body.strip(), scripts=scripts,
                       description=html.escape(meta.get("description", DESCRIPTION if lang == "en" else DESCRIPTION_ZH)), site=SITE,
                       image=meta.get("image", "og.png" if lang == "en" else "og-zh.png"),
                       image_alt=html.escape(meta.get("image_alt", IMAGE_ALT if lang == "en" else IMAGE_ALT_ZH)),
                       body_class=f' class="{meta["theme"]}"' if meta.get("theme") else "",
                       styles="".join(f'<link rel="stylesheet" href="{s.strip()}">\n' for s in meta.get("style", "").split(",") if s.strip()),
                       mark=MARK, try_current=' aria-current="page"' if meta.get("nav") == "try" else "",
                       lang_attr="en" if lang == "en" else "zh-CN", og_locale="en_US" if lang == "en" else "zh_CN",
                       en_path=en_path, zh_path=zh_path, lang_switch=switch)
    zh = lang == "zh"
    foot = f"X（推特）@{X_HANDLE}" if zh else f"@{X_HANDLE} on X"
    for mark, linked, plain in [
        ("%X_HEAD%", f'<a class="site-source" href="{X_URL}">@{X_HANDLE}</a>\n', ""),
        ("%X_FOOT%", f'<li><a href="{X_URL}">{foot}</a></li>', ""),
        ("%X_LINK%", f'<a href="{X_URL}">@{X_HANDLE}</a>', "我们的 X 账号" if zh else "our X account"),
    ]:
        out = out.replace(mark, linked if X_HANDLE else plain)
    if lang == "zh":
        # keep visitors in Chinese: internal page links (not /api, /cli, …) point into /zh/
        out = ZH_LINK.sub('href="/zh/', out).replace('href="/zh/"', 'href="/zh/"')
        out = out.replace(f'href="/zh/" hreflang="en"', f'href="/" hreflang="en"')
        for page in PAGES:
            out = out.replace(f'href="/zh/{page}" hreflang="en"', f'href="/{page}" hreflang="en"')
    return out

DESCRIPTION_ZH = "在 BNB 智能链开发网上发送后量子交易：ML-DSA-44 与 SLH-DSA 预编译合约、支持大体积操作的打包器，以及代付 Gas 的 Paymaster。无需安装任何软件。"
IMAGE_ALT_ZH = "PQLane 开发网上的 ML-DSA-44 与 SLH-DSA 签名按字节绘制，旁边是 65 字节的 ECDSA 签名"
(root / "public" / "zh").mkdir(exist_ok=True)
for src in sorted((root / "src").glob("*.html")):
    (root / "public" / src.name).write_text(render(src, "en"))
    zh = root / "src" / "zh" / src.name
    if zh.exists():
        (root / "public" / "zh" / src.name).write_text(render(zh, "zh"))
        print("built", src.name, "+ zh")
    else:
        print("built", src.name)
