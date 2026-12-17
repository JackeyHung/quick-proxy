<p align="center">
  <img src="icons/icon128.png" width="88" height="88" alt="JadeSwitch Proxy Logo" />
</p>

<h1 align="center">JadeSwitch Proxy</h1>

<p align="center">
  极简、开源、零依赖的 Chrome / Edge 代理切换扩展（Manifest V3）<br/>
  Minimal, open-source, zero-dependency Chrome / Edge MV3 proxy switcher
</p>

打开插件，粘贴一行 `IP:端口:用户名:密码`，**立即切换当前浏览器的出口 IP**，不影响电脑系统网络和其他软件。

Paste a single `host:port:username:password` line to switch **only this browser's IP** instantly — no OS proxy changes, no build tools, no login popups.

> **Disclaimer**: JadeSwitch Proxy is an independent, open-source browser utility. It does not sell proxies and is not affiliated with or endorsed by any proxy service provider.

---

## Features / 核心特性

- **One-line Paste & Switch / 一行粘贴即切换**  
  Supports `host:port:user:pass`, `host:port`, `user:pass@host:port`, `http://user:pass@host:port`, `https://...`, and `socks5://host:port`.
- **Silent Proxy Auth (MV3) / 静默自动鉴权**  
  Uses Manifest V3 `webRequestAuthProvider` (`onAuthRequired` + `asyncBlocking`) to authenticate proxies automatically without browser username/password popups.
- **Browser-Only Isolation / 仅影响当前浏览器**  
  Uses `chrome.proxy.settings` without modifying OS system network settings. Other apps on your computer remain untouched.
- **Clickable Proxy List / 历史代理列表一键切换**  
  Automatically remembers recently used proxies locally (`chrome.storage.local`) with cached exit region tags — click any row to switch instantly.
- **Live Exit IP Check / 实时出口 IP 检测**  
  Displays active exit IP, country/city, ISP, and latency directly inside the popup, plus a green `ON` toolbar badge.
- **Zero Build & Privacy-First / 零构建、纯本地**  
  Pure vanilla HTML/CSS/JS. No telemetry, no analytics, no cloud sync (`storage.local` only).

---

## Installation / 安装方法

No build step required / 无需编译：

1. Download or clone this repository / 下载或克隆本仓库：
   ```bash
   git clone https://github.com/JackeyHung/quick-proxy.git
   ```
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode** (开启右上角「开发者模式」).
4. Click **Load unpacked** (点击「加载已解压的扩展程序」) and select the `quick-proxy` folder.
5. *(Optional)* Open extension **Details** and enable **Allow in Incognito** (「在无痕模式下启用」) if you also want Incognito windows to use the switched IP.

---

## Supported Formats / 支持的代理格式

| Format / 格式 | Example / 示例 |
| --- | --- |
| `IP:PORT:USER:PASS` (HTTP) | `203.0.113.10:8080:myuser:mypass` |
| `IP:PORT` (HTTP, no auth) | `203.0.113.10:8080` |
| `USER:PASS@IP:PORT` (HTTP) | `myuser:mypass@203.0.113.10:8080` |
| Full URL (`http` / `https`) | `http://myuser:mypass@203.0.113.10:8080` |
| `socks5` (no auth) | `socks5://203.0.113.10:1080` |

> **Note on SOCKS5 authentication**: Chromium's `chrome.webRequest.onAuthRequired` API natively supports authenticated **HTTP / HTTPS** proxies, but does not support username/password authentication for **SOCKS5** proxies. If your proxy provider offers both protocols, use the HTTP/HTTPS endpoint.

---

## Project Structure / 目录结构

```text
quick-proxy/
├── manifest.json      # Chrome Manifest V3 configuration
├── proxy-parser.js    # Shared proxy format parser & validator
├── background.js      # Service worker (proxy settings, silent auth, IP check)
├── popup.html         # Extension popup markup
├── popup.css          # Minimal light/dark-mode styles
├── popup.js           # Popup interaction & clickable proxy list
├── icons/             # Extension icons (16 / 32 / 48 / 128px)
├── LICENSE            # MIT License
└── README.md
```

---

## Privacy & License

- Privacy Policy / 隐私政策：[PRIVACY.md](PRIVACY.md)
- License：[MIT](LICENSE)
