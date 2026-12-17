/**
 * JadeSwitch Proxy - Shared proxy string parser & helpers.
 * Supports:
 *   - host:port:user:pass
 *   - host:port
 *   - user:pass@host:port
 *   - http://user:pass@host:port
 *   - https://user:pass@host:port
 *   - socks5://host:port (no auth; Chrome MV3 does not support SOCKS5 auth via onAuthRequired)
 */
(function (root) {
  "use strict";

  const VALID_SCHEMES = new Set(["http", "https", "socks5"]);

  function validatePort(portStr) {
    if (!/^\d{1,5}$/.test(String(portStr))) {
      throw new Error("端口必须是 1~65535 的数字");
    }
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("端口超出有效范围 (1~65535)");
    }
    return port;
  }

  function validateHost(host) {
    const clean = String(host || "").trim();
    if (!clean || /\s/.test(clean) || clean.includes("/")) {
      throw new Error("代理主机地址格式不正确");
    }
    return clean;
  }

  function buildProxyId(p) {
    return `${p.scheme}://${p.host}:${p.port}@${p.username || ""}`;
  }

  function formatRaw(p) {
    if (p.scheme === "http") {
      if (p.username) {
        return `${p.host}:${p.port}:${p.username}:${p.password}`;
      }
      return `${p.host}:${p.port}`;
    }
    if (p.username) {
      return `${p.scheme}://${encodeURIComponent(p.username)}:${encodeURIComponent(p.password)}@${p.host}:${p.port}`;
    }
    return `${p.scheme}://${p.host}:${p.port}`;
  }

  function parseProxyInput(input) {
    let text = String(input || "").trim();
    // Strip optional wrapping quotes or braces from copied snippets
    text = text.replace(/^[\s"'`{[\(]+|[\s"'`}\])]+$/g, "").trim();
    if (!text) {
      throw new Error("请输入代理地址，例如：203.0.113.10:8080:user:pass");
    }

    let scheme = "http";
    let host = "";
    let port = 0;
    let username = "";
    let password = "";

    if (text.includes("://")) {
      let url;
      try {
        url = new URL(text);
      } catch {
        throw new Error("代理 URL 格式无效");
      }
      scheme = url.protocol.replace(":", "").toLowerCase();
      if (scheme === "socks5h") scheme = "socks5";
      if (!VALID_SCHEMES.has(scheme)) {
        throw new Error(`不支持的协议 "${scheme}"，仅支持 http / https / socks5`);
      }
      host = validateHost(url.hostname);
      port = validatePort(url.port);
      username = url.username ? decodeURIComponent(url.username) : "";
      password = url.password ? decodeURIComponent(url.password) : "";
    } else if (text.includes("@")) {
      // user:pass@host:port
      const atIdx = text.lastIndexOf("@");
      const authPart = text.slice(0, atIdx);
      const addrPart = text.slice(atIdx + 1);
      const colonAddr = addrPart.lastIndexOf(":");
      if (colonAddr === -1) {
        throw new Error("缺少端口号，格式应为 user:pass@host:port");
      }
      host = validateHost(addrPart.slice(0, colonAddr));
      port = validatePort(addrPart.slice(colonAddr + 1));
      const colonAuth = authPart.indexOf(":");
      if (colonAuth === -1) {
        username = authPart.trim();
        password = "";
      } else {
        username = authPart.slice(0, colonAuth).trim();
        password = authPart.slice(colonAuth + 1);
      }
    } else {
      // host:port or host:port:user:pass
      const parts = text.split(":");
      if (parts.length === 2) {
        host = validateHost(parts[0]);
        port = validatePort(parts[1]);
      } else if (parts.length >= 4) {
        host = validateHost(parts[0]);
        port = validatePort(parts[1]);
        username = parts[2].trim();
        password = parts.slice(3).join(":");
      } else {
        throw new Error("格式无法识别，请使用 IP:端口:用户名:密码 或 IP:端口");
      }
    }

    if (scheme === "socks5" && (username || password)) {
      throw new Error(
        "Chrome 浏览器原生不支持带账密的 SOCKS5 代理认证，请改用 HTTP/HTTPS 代理"
      );
    }

    const proxy = {
      scheme,
      host,
      port,
      username,
      password,
    };
    proxy.id = buildProxyId(proxy);
    proxy.raw = formatRaw(proxy);
    return proxy;
  }

  const api = {
    parseProxyInput,
    buildProxyId,
    formatRaw,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.ProxyLineParser = api;
})(typeof globalThis !== "undefined" ? globalThis : self);
