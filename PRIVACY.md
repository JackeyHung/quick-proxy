# Privacy Policy for JadeSwitch Proxy

**Effective Date:** December 21, 2026  
**Repository:** https://github.com/JackeyHung/quick-proxy

---

## English

### 1. Summary
JadeSwitch Proxy is an open-source, local-first browser proxy switcher. **We do not collect, track, sell, or transmit your personal data, browsing history, or proxy credentials to any developer server.**

### 2. Data Stored Locally
All user-entered data and preferences — including the active proxy address, optional proxy username/password, your saved proxy list with custom labels and pinned items, custom bypass list, language preference, and password-masking toggle — are stored exclusively on your own device using Chrome's `chrome.storage.local` API. None of this data is synced to the cloud (`chrome.storage.sync` is not used) or transmitted to the developer.

You can delete individual entries or clear all stored history at any time inside the extension popup, or uninstall the extension to remove all stored data permanently.

### 3. Network Requests
JadeSwitch Proxy only initiates network requests in the following user-driven situations:
- **Proxy Routing & Authentication:** Your browser routes web traffic through the proxy server you explicitly enter, and JadeSwitch Proxy supplies your proxy credentials locally via `chrome.webRequest.onAuthRequired` when your proxy responds with HTTP `407 Proxy Authentication Required`.
- **Exit IP Verification:** When you open the popup, switch proxies, or click refresh, JadeSwitch Proxy queries a public IP lookup endpoint (`https://ipinfo.io/json`, with `https://get.geojs.io/v1/ip/geo.json` and `https://api.ipify.org?format=json` as fallbacks) solely to display your current browser exit IP, country/region, ISP, and latency inside the popup.

### 4. Permissions Explanation
- `proxy`: Applies or clears browser-level proxy settings (`chrome.proxy.settings`) when requested by the user.
- `storage`: Saves active proxy state, saved proxies (labels/pins), custom bypass list, language preference, and password-masking toggle locally on the user's device.
- `webRequest` & `webRequestAuthProvider`: Handles HTTP proxy authentication challenges (`onAuthRequired`) silently for proxies with username/password credentials.
- `<all_urls>`: Required by Chromium so proxy authentication challenges can be answered regardless of which website the user is visiting, and to query the IP lookup endpoints.

### 5. Contact
If you have any questions about this privacy policy, please open an issue at:  
https://github.com/JackeyHung/quick-proxy/issues

---

## 简体中文

### 1. 概述
JadeSwitch Proxy 是一款开源、纯本地运行的浏览器代理切换扩展。**我们不会收集、追踪、出售或向任何开发者服务器上传你的个人信息、浏览记录或代理账号密码。**

### 2. 本地存储数据
你输入的当前代理地址、可选代理用户名/密码、已保存代理列表（含自定义标签与置顶状态）、自定义直连白名单（Bypass List）、界面语言偏好以及密码掩码开关状态，均仅保存在你本机浏览器的 `chrome.storage.local` 中；不使用云端同步（`chrome.storage.sync`），也不会发送给开发者或任何第三方统计服务。

你可以随时在插件弹窗中删除单条记录或一键清空全部历史记录，也可以通过卸载扩展彻底删除所有本地数据。

### 3. 网络请求说明
JadeSwitch Proxy 仅在以下明确场景下产生网络请求：
- **代理转发与认证**：浏览器按你手动填写的代理地址转发网页流量；当代理服务器返回 `407` 认证质询时，插件在本地通过 `chrome.webRequest.onAuthRequired` 自动提供你填写的代理账密。
- **出口 IP 检测**：当你打开弹窗、切换代理或点击检测按钮时，插件会请求公开 IP 查询接口（首选 `https://ipinfo.io/json`，备用 `https://get.geojs.io/v1/ip/geo.json` 与 `https://api.ipify.org?format=json`），仅用于在弹窗中展示当前出口 IP、国家地区、ISP 与延迟。

### 4. 权限说明
- `proxy`：按用户指令设置或清除当前浏览器代理。
- `storage`：在本地保存当前生效代理、常用代理列表（含标签与置顶）、直连白名单、语言偏好与密码掩码设置。
- `webRequest` 与 `webRequestAuthProvider`：静默响应代理服务器的 `407` 认证请求，避免反复弹出登录框。
- `<all_urls>`：Chrome 要求声明此主机权限才能对用户访问的任意网站触发代理认证回调，以及请求出口 IP 检测接口。

### 5. 联系方式
如有隐私相关问题，请在 GitHub 仓库提交 Issue：  
https://github.com/JackeyHung/quick-proxy/issues
