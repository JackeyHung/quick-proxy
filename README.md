<p align="center">
  <img src="icons/icon128.png" width="88" height="88" alt="JadeSwitch Proxy Logo" />
</p>

<h1 align="center">JadeSwitch Proxy</h1>

<p align="center">
  Minimal, open-source, zero-dependency Chrome / Edge MV3 proxy switcher<br/>
  极简、开源、零依赖的 Chrome / Edge 代理切换扩展（Manifest V3）
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/jadeswitch-proxy/iecmecejipdpmblhdbcliffcembdacfo"><strong>Install from Chrome Web Store</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/JackeyHung/quick-proxy/releases"><strong>Download Release ZIP</strong></a>
  &nbsp;·&nbsp;
  <a href="PRIVACY.md">Privacy Policy</a>
  &nbsp;·&nbsp;
  <a href="LICENSE">MIT License</a>
</p>

Paste a single `host:port:username:password` line — or bulk-import a list — to switch **only this browser's IP** instantly, with zero OS proxy changes, zero build tools, and zero login popups.

打开插件，粘贴一行 `IP:端口:用户名:密码`（或批量导入多条代理），**立即切换当前浏览器的出口 IP**，不影响电脑系统网络和其他软件。

> **Disclaimer**: JadeSwitch Proxy is an independent, open-source browser utility. It does not sell proxies and is not affiliated with or endorsed by any proxy service provider.

---

## Features / 核心特性

- **One-Line Switch & Bulk Import / Export · 一行切换与批量导入导出**  
  Supports `host:port:user:pass`, `host:port`, `user:pass@host:port`, `http://...`, `https://...`, and passwordless `socks5://`, plus space, comma, or tab-separated lines. Paste multiple lines to bulk-import, or export your saved list anytime.
- **Silent Proxy Auth & Password Masking · 静默鉴权与密码掩码**  
  Uses Manifest V3 `webRequestAuthProvider` (`onAuthRequired` + `asyncBlocking`) to authenticate HTTP/HTTPS proxies silently without browser login popups, with optional password masking in the UI.
- **Labels, Pinning, Search & One-Click Rotate · 标签、置顶、搜索与一键轮换**  
  Save up to 50 proxies locally (`chrome.storage.local`) with custom labels, pinned favorites, live search, and one-click **Rotate / Next** switching.
- **Custom Bypass List & Browser-Only Isolation · 自定义直连白名单与浏览器级隔离**  
  Uses `chrome.proxy.settings` without modifying OS system network settings, and lets you configure hosts/domains that bypass the proxy.
- **Live Exit IP Check with Country Flag & Click-to-Copy · 实时出口 IP 检测**  
  Displays active exit IP with country flag, click-to-copy, region, ISP, and latency inside the popup, backed by multi-endpoint fallback (`ipinfo.io`, `get.geojs.io`, `api.ipify.org`) and a green `ON` toolbar badge.
- **8 Built-in Languages · 原生多语言支持**  
  Auto-detects your browser language with a manual switcher for `en`, `zh_CN`, `zh_TW`, `ja`, `ko`, `es`, `pt_BR`, and `ru`.
- **Zero Build & Privacy-First · 零构建、纯本地**  
  Pure vanilla HTML/CSS/JS. No telemetry, no analytics, no cloud sync (`chrome.storage.local` only).

---

## Installation / 安装方法

### Option 1: Chrome Web Store (Recommended / 推荐)

Install directly in Chrome, Edge, Brave, or other Chromium browsers:

👉 **[Install JadeSwitch Proxy on Chrome Web Store](https://chromewebstore.google.com/detail/jadeswitch-proxy/iecmecejipdpmblhdbcliffcembdacfo)**

### Option 2: Load Unpacked from GitHub (Zero Build / 免编译手动加载)

1. Download the latest ZIP from [GitHub Releases](https://github.com/JackeyHung/quick-proxy/releases) (unzip it), or clone this repository / 从 Releases 下载压缩包解压，或克隆本仓库：
   ```bash
   git clone https://github.com/JackeyHung/quick-proxy.git
   ```
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode**（开启右上角「开发者模式」）.
4. Click **Load unpacked**（点击「加载已解压的扩展程序」）and select the `quick-proxy` (or unzipped) folder.
5. *(Optional)* Open extension **Details** and enable **Allow in Incognito**（「在无痕模式下启用」）if you also want Incognito windows to use the switched IP.

---

## Supported Formats / 支持的代理格式

| Format / 格式 | Example / 示例 |
| --- | --- |
| `IP:PORT:USER:PASS` (HTTP) | `203.0.113.10:8080:myuser:mypass` |
| `IP:PORT` (HTTP, no auth) | `203.0.113.10:8080` |
| `USER:PASS@IP:PORT` (HTTP) | `myuser:mypass@203.0.113.10:8080` |
| `IP:PORT@USER:PASS` (HTTP) | `203.0.113.10:8080@myuser:mypass` |
| Space / Comma / Tab-separated | `203.0.113.10 8080 myuser mypass` |
| Full URL (`http` / `https`) | `http://myuser:mypass@203.0.113.10:8080` |
| `socks5` (no auth) | `socks5://203.0.113.10:1080` |

> **Note on SOCKS5 authentication**: Chromium's `chrome.webRequest.onAuthRequired` API natively supports authenticated **HTTP / HTTPS** proxies, but does not support username/password authentication for **SOCKS5** proxies. If your proxy provider offers both protocols, use the HTTP/HTTPS endpoint.

---

## Project Structure / 目录结构

```text
quick-proxy/
├── manifest.json      # Chrome Manifest V3 configuration (default_locale: "en")
├── proxy-parser.js    # Shared proxy format parser & validator
├── i18n.js            # Internationalization helper & 8-language switcher
├── background.js      # Service worker (proxy settings, silent auth, IP check)
├── popup.html         # Extension popup markup
├── popup.css          # Minimal light/dark-mode styles
├── popup.js           # Popup interaction, labels, pinning, rotate, bypass list
├── _locales/          # Localization bundles (en, zh_CN, zh_TW, ja, ko, es, pt_BR, ru)
├── icons/             # Extension icons (16 / 32 / 48 / 128px)
├── LICENSE            # MIT License
└── README.md
```

---

## Privacy & License

- Privacy Policy / 隐私政策：[PRIVACY.md](PRIVACY.md)
- License：[MIT](LICENSE)
