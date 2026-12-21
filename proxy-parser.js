/**
 * JadeSwitch Proxy - Shared proxy string parser & helpers.
 * Supports:
 *   - host:port:user:pass (including colons in password or @ in username)
 *   - host:port
 *   - host port user pass / host,port,user,pass / host;port;user;pass
 *   - host port / host,port
 *   - host:port user:pass
 *   - user:pass@host:port / user@host:port
 *   - host:port@user:pass / host:port@user
 *   - http://user:pass@host:port
 *   - https://user:pass@host:port
 *   - socks5://host:port (no auth; Chrome MV3 does not support SOCKS5 auth via onAuthRequired)
 */
(function (root) {
  "use strict";

  const VALID_SCHEMES = new Set(["http", "https", "socks5"]);
  const MASK_BULLETS = "••••••••";

  const ERROR_CODES = {
    EMPTY_INPUT: "EMPTY_INPUT",
    INVALID_PORT_FORMAT: "INVALID_PORT_FORMAT",
    PORT_OUT_OF_RANGE: "PORT_OUT_OF_RANGE",
    INVALID_HOST: "INVALID_HOST",
    INVALID_URL: "INVALID_URL",
    UNSUPPORTED_SCHEME: "UNSUPPORTED_SCHEME",
    MISSING_PORT: "MISSING_PORT",
    UNRECOGNIZED_FORMAT: "UNRECOGNIZED_FORMAT",
    SOCKS5_AUTH_UNSUPPORTED: "SOCKS5_AUTH_UNSUPPORTED",
  };

  class ProxyParseError extends Error {
    constructor(code, message, params) {
      super(message);
      this.name = "ProxyParseError";
      this.code = code;
      this.params = params || {};
    }
  }

  function isValidPortStr(portStr) {
    if (!/^\d{1,5}$/.test(String(portStr))) {
      return false;
    }
    const port = Number(portStr);
    return Number.isInteger(port) && port >= 1 && port <= 65535;
  }

  function isValidHostStr(host) {
    const clean = String(host || "").trim();
    return Boolean(clean && !/\s/.test(clean) && !clean.includes("/"));
  }

  function validatePort(portStr) {
    if (!/^\d{1,5}$/.test(String(portStr))) {
      throw new ProxyParseError(
        ERROR_CODES.INVALID_PORT_FORMAT,
        "Port must be a number between 1 and 65535"
      );
    }
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ProxyParseError(
        ERROR_CODES.PORT_OUT_OF_RANGE,
        "Port must be between 1 and 65535"
      );
    }
    return port;
  }

  function validateHost(host) {
    const clean = String(host || "").trim();
    if (!clean || /\s/.test(clean) || clean.includes("/")) {
      throw new ProxyParseError(
        ERROR_CODES.INVALID_HOST,
        "Invalid proxy host address"
      );
    }
    return clean;
  }

  function splitAuthPart(authPart) {
    const colonIdx = authPart.indexOf(":");
    if (colonIdx === -1) {
      return { username: authPart.trim(), password: "" };
    }
    return {
      username: authPart.slice(0, colonIdx).trim(),
      password: authPart.slice(colonIdx + 1),
    };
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
      throw new ProxyParseError(
        ERROR_CODES.EMPTY_INPUT,
        "Please enter a proxy address, e.g. 203.0.113.10:8080:user:pass"
      );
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
        throw new ProxyParseError(
          ERROR_CODES.INVALID_URL,
          "Invalid proxy URL format"
        );
      }
      scheme = url.protocol.replace(":", "").toLowerCase();
      if (scheme === "socks5h") scheme = "socks5";
      if (!VALID_SCHEMES.has(scheme)) {
        throw new ProxyParseError(
          ERROR_CODES.UNSUPPORTED_SCHEME,
          `Unsupported scheme "${scheme}". Use http, https, or socks5`,
          { scheme }
        );
      }
      host = validateHost(url.hostname);
      port = validatePort(url.port);
      try {
        username = url.username ? decodeURIComponent(url.username) : "";
        password = url.password ? decodeURIComponent(url.password) : "";
      } catch {
        throw new ProxyParseError(
          ERROR_CODES.INVALID_URL,
          "Invalid proxy URL format"
        );
      }
    } else if (!text.includes("@")) {
      const tokens = text.split(/[\s,;]+/).filter(Boolean);
      if (
        tokens.length === 4 &&
        !tokens[0].includes(":") &&
        isValidPortStr(tokens[1])
      ) {
        host = validateHost(tokens[0]);
        port = validatePort(tokens[1]);
        username = tokens[2].trim();
        password = tokens[3];
      } else if (
        tokens.length === 2 &&
        !tokens[0].includes(":") &&
        isValidPortStr(tokens[1])
      ) {
        host = validateHost(tokens[0]);
        port = validatePort(tokens[1]);
      } else if (
        tokens.length === 2 &&
        /^[^:\s]+:\d{1,5}$/.test(tokens[0]) &&
        tokens[1].includes(":")
      ) {
        const hp = tokens[0].split(":");
        host = validateHost(hp[0]);
        port = validatePort(hp[1]);
        ({ username, password } = splitAuthPart(tokens[1]));
      } else {
        // Colon-separated: host:port or host:port:user:pass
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
          throw new ProxyParseError(
            ERROR_CODES.UNRECOGNIZED_FORMAT,
            "Unrecognized format. Use host:port:user:pass or host:port"
          );
        }
      }
    } else {
      // @-containing formats (no scheme)
      const lastAt = text.lastIndexOf("@");
      const left = text.slice(0, lastAt);
      const right = text.slice(lastAt + 1);
      const rightColon = right.lastIndexOf(":");

      if (rightColon !== -1 && isValidPortStr(right.slice(rightColon + 1))) {
        // user:pass@host:port or user@host:port
        host = validateHost(right.slice(0, rightColon));
        port = validatePort(right.slice(rightColon + 1));
        ({ username, password } = splitAuthPart(left));
      } else {
        const firstAt = text.indexOf("@");
        const firstLeft = text.slice(0, firstAt);
        const firstRight = text.slice(firstAt + 1);
        const leftParts = firstLeft.split(":");

        if (
          leftParts.length === 2 &&
          isValidHostStr(leftParts[0]) &&
          isValidPortStr(leftParts[1])
        ) {
          // host:port@user:pass or host:port@user
          host = validateHost(leftParts[0]);
          port = validatePort(leftParts[1]);
          ({ username, password } = splitAuthPart(firstRight));
        } else {
          // e.g. host:port:user@email.com:pass
          const colonParts = text.split(":");
          if (
            colonParts.length >= 4 &&
            isValidHostStr(colonParts[0]) &&
            isValidPortStr(colonParts[1])
          ) {
            host = validateHost(colonParts[0]);
            port = validatePort(colonParts[1]);
            username = colonParts[2].trim();
            password = colonParts.slice(3).join(":");
          } else {
            throw new ProxyParseError(
              ERROR_CODES.MISSING_PORT,
              "Missing port number. Expected user:pass@host:port"
            );
          }
        }
      }
    }

    if (scheme === "socks5" && (username || password)) {
      throw new ProxyParseError(
        ERROR_CODES.SOCKS5_AUTH_UNSUPPORTED,
        "Chrome does not support authenticated SOCKS5 proxies natively. Use HTTP or HTTPS instead"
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

  function maskProxyRaw(rawOrObj) {
    const isString = typeof rawOrObj === "string";
    let proxy;
    let fallback;

    if (isString) {
      fallback = rawOrObj;
      try {
        proxy = parseProxyInput(rawOrObj);
      } catch {
        return rawOrObj;
      }
    } else if (rawOrObj && typeof rawOrObj === "object") {
      proxy = rawOrObj;
      fallback = rawOrObj.raw || formatRaw(rawOrObj);
    } else {
      return "";
    }

    if (!proxy.username || !proxy.password) {
      return fallback;
    }

    if (proxy.scheme === "http") {
      return `${proxy.host}:${proxy.port}:${proxy.username}:${MASK_BULLETS}`;
    }
    return `${proxy.scheme}://${encodeURIComponent(proxy.username)}:${MASK_BULLETS}@${proxy.host}:${proxy.port}`;
  }

  function parseProxyBatch(text) {
    const lines = String(text || "").split(/\r?\n/);
    const items = [];
    const errors = [];
    const seenIndex = new Map();

    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i].trim();
      if (!raw || raw.startsWith("#") || raw.startsWith("//")) {
        continue;
      }
      try {
        const proxy = parseProxyInput(raw);
        if (seenIndex.has(proxy.id)) {
          items[seenIndex.get(proxy.id)] = proxy;
        } else {
          seenIndex.set(proxy.id, items.length);
          items.push(proxy);
        }
      } catch (err) {
        errors.push({
          line: i + 1,
          raw,
          code: err?.code || ERROR_CODES.UNRECOGNIZED_FORMAT,
          params: err?.params || {},
          message: err?.message || "Invalid proxy line",
        });
      }
    }

    return { items, errors };
  }

  function countryCodeToFlag(cc) {
    const code = String(cc || "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) {
      return "";
    }
    return String.fromCodePoint(
      0x1f1e6 + (code.charCodeAt(0) - 65),
      0x1f1e6 + (code.charCodeAt(1) - 65)
    );
  }

  const api = {
    parseProxyInput,
    parseProxyBatch,
    buildProxyId,
    formatRaw,
    maskProxyRaw,
    countryCodeToFlag,
    ProxyParseError,
    ERROR_CODES,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.ProxyLineParser = api;
})(typeof globalThis !== "undefined" ? globalThis : self);
