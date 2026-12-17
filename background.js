/**
 * JadeSwitch Proxy - MV3 Service Worker
 * Manages browser-scoped proxy switching, silent proxy authentication,
 * history persistence, badge state, and exit IP verification.
 */
importScripts("proxy-parser.js");

const STORAGE_KEYS = {
  ACTIVE: "qp_active_proxy",
  HISTORY: "qp_proxy_history",
  LAST_ERROR: "qp_last_auth_error",
};

const MAX_HISTORY = 15;
const BYPASS_LIST = ["localhost", "127.0.0.1", "[::1]", "<local>"];

let cachedActiveProxy = null;
const authAttempts = new Map();

function pruneAuthAttempts() {
  if (authAttempts.size > 100) {
    const keys = Array.from(authAttempts.keys()).slice(0, 50);
    for (const k of keys) authAttempts.delete(k);
  }
}

async function getStoredActiveProxy() {
  if (cachedActiveProxy !== null) {
    return cachedActiveProxy;
  }
  const data = await chrome.storage.local.get(STORAGE_KEYS.ACTIVE);
  cachedActiveProxy = data[STORAGE_KEYS.ACTIVE] || null;
  return cachedActiveProxy;
}

function updateBadge(proxy) {
  if (proxy) {
    chrome.action.setBadgeText({ text: "ON" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#10b981" }).catch(() => {});
    chrome.action
      .setTitle({ title: `JadeSwitch Proxy · 已开启 (${proxy.host}:${proxy.port})` })
      .catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
    chrome.action.setTitle({ title: "JadeSwitch Proxy · 未开启（默认网络）" }).catch(() => {});
  }
}

async function applyChromeProxy(proxy) {
  const config = {
    mode: "fixed_servers",
    rules: {
      singleProxy: {
        scheme: proxy.scheme || "http",
        host: proxy.host,
        port: Number(proxy.port),
      },
      bypassList: BYPASS_LIST,
    },
  };
  await chrome.proxy.settings.set({ value: config, scope: "regular" });
}

async function upsertHistory(proxy, locationMeta) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = Array.isArray(data[STORAGE_KEYS.HISTORY])
    ? data[STORAGE_KEYS.HISTORY]
    : [];

  const existing = history.find((item) => item.id === proxy.id);
  const entry = {
    id: proxy.id,
    scheme: proxy.scheme,
    host: proxy.host,
    port: proxy.port,
    username: proxy.username || "",
    password: proxy.password || "",
    raw: proxy.raw || globalThis.ProxyLineParser.formatRaw(proxy),
    location: locationMeta || existing?.location || "",
    exitIp: existing?.exitIp || "",
    updatedAt: Date.now(),
  };

  const next = [entry, ...history.filter((item) => item.id !== proxy.id)].slice(
    0,
    MAX_HISTORY
  );
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  return next;
}

async function updateHistoryMeta(proxyId, exitIp, location) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = Array.isArray(data[STORAGE_KEYS.HISTORY])
    ? data[STORAGE_KEYS.HISTORY]
    : [];
  let changed = false;
  const next = history.map((item) => {
    if (item.id === proxyId) {
      changed = true;
      return {
        ...item,
        exitIp: exitIp || item.exitIp || "",
        location: location || item.location || "",
      };
    }
    return item;
  });
  if (changed) {
    await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  }
  return next;
}

async function enableProxy(rawOrObj) {
  const proxy =
    typeof rawOrObj === "string"
      ? globalThis.ProxyLineParser.parseProxyInput(rawOrObj)
      : globalThis.ProxyLineParser.parseProxyInput(
          rawOrObj.raw || globalThis.ProxyLineParser.formatRaw(rawOrObj)
        );

  cachedActiveProxy = proxy;
  authAttempts.clear();
  await chrome.storage.local.set({
    [STORAGE_KEYS.ACTIVE]: proxy,
    [STORAGE_KEYS.LAST_ERROR]: "",
  });
  await applyChromeProxy(proxy);
  await new Promise((r) => setTimeout(r, 180));
  const history = await upsertHistory(proxy);
  updateBadge(proxy);
  return { ok: true, activeProxy: proxy, history };
}

async function disableProxy() {
  cachedActiveProxy = null;
  authAttempts.clear();
  await chrome.proxy.settings.clear({ scope: "regular" });
  await new Promise((r) => setTimeout(r, 180));
  await chrome.storage.local.set({
    [STORAGE_KEYS.ACTIVE]: null,
    [STORAGE_KEYS.LAST_ERROR]: "",
  });
  updateBadge(null);
  return { ok: true };
}

async function removeHistoryItem(proxyId) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = Array.isArray(data[STORAGE_KEYS.HISTORY])
    ? data[STORAGE_KEYS.HISTORY]
    : [];
  const next = history.filter((item) => item.id !== proxyId);
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  return { ok: true, history: next };
}

async function clearHistory() {
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: [] });
  return { ok: true, history: [] };
}

async function fetchWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function checkExitIp() {
  const t0 = Date.now();
  const active = await getStoredActiveProxy();

  // Try ipinfo.io first (HTTPS, rich geo + org), fallback to api.ipify.org
  try {
    const info = await fetchWithTimeout("https://ipinfo.io/json", 9000);
    const latencyMs = Date.now() - t0;
    const ip = info.ip || "";
    const locParts = [info.country, info.city || info.region].filter(Boolean);
    const location = locParts.join(" · ");
    const org = info.org || "";
    if (active && ip) {
      await updateHistoryMeta(active.id, ip, location);
    }
    return { ok: true, ip, location, org, latencyMs };
  } catch {
    // Fallback to api.ipify.org
    try {
      const info2 = await fetchWithTimeout(
        "https://api.ipify.org?format=json",
        8000
      );
      const latencyMs = Date.now() - t0;
      const ip = info2.ip || "";
      if (active && ip) {
        await updateHistoryMeta(active.id, ip, "");
      }
      return { ok: true, ip, location: "", org: "", latencyMs };
    } catch (err) {
      const errData = await chrome.storage.local.get(STORAGE_KEYS.LAST_ERROR);
      const authErr = errData[STORAGE_KEYS.LAST_ERROR] || "";
      return {
        ok: false,
        error:
          authErr ||
          (err?.name === "AbortError"
            ? "连接超时，请检查代理 IP 是否可用"
            : `检测失败: ${err?.message || "网络不可达"}`),
      };
    }
  }
}

/**
 * MV3 Silent Proxy Auth Handler
 * Must be registered synchronously at top-level so Chrome wakes the worker on 407.
 */
chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    if (!details.isProxy) {
      callback({});
      return;
    }

    const reqId = details.requestId || `${details.challenger?.host}:${details.challenger?.port}`;
    const tries = (authAttempts.get(reqId) || 0) + 1;
    authAttempts.set(reqId, tries);
    pruneAuthAttempts();

    if (tries > 2) {
      chrome.storage.local
        .set({ [STORAGE_KEYS.LAST_ERROR]: "代理用户名或密码认证失败 (407)" })
        .catch(() => {});
      callback({ cancel: true });
      return;
    }

    const respondWithProxy = (proxy) => {
      if (proxy && proxy.username) {
        callback({
          authCredentials: {
            username: proxy.username,
            password: proxy.password || "",
          },
        });
      } else {
        callback({});
      }
    };

    if (cachedActiveProxy !== null) {
      respondWithProxy(cachedActiveProxy);
      return;
    }

    // Service worker just woke up: hydrate from storage asynchronously
    chrome.storage.local
      .get(STORAGE_KEYS.ACTIVE)
      .then((data) => {
        cachedActiveProxy = data[STORAGE_KEYS.ACTIVE] || null;
        respondWithProxy(cachedActiveProxy);
      })
      .catch(() => callback({}));
  },
  { urls: ["<all_urls>"] },
  ["asyncBlocking"]
);

// Restore proxy settings & badge when browser starts or extension reloads
async function syncStateOnBoot() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ACTIVE);
  const active = data[STORAGE_KEYS.ACTIVE] || null;
  cachedActiveProxy = active;
  if (active) {
    try {
      await applyChromeProxy(active);
    } catch {}
  }
  updateBadge(active);
}

chrome.runtime.onStartup.addListener(() => {
  syncStateOnBoot();
});

chrome.runtime.onInstalled.addListener(() => {
  syncStateOnBoot();
});

syncStateOnBoot();

// Popup message router
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case "GET_STATE": {
          const data = await chrome.storage.local.get([
            STORAGE_KEYS.ACTIVE,
            STORAGE_KEYS.HISTORY,
            STORAGE_KEYS.LAST_ERROR,
          ]);
          const activeProxy = data[STORAGE_KEYS.ACTIVE] || null;
          cachedActiveProxy = activeProxy;
          const history = Array.isArray(data[STORAGE_KEYS.HISTORY])
            ? data[STORAGE_KEYS.HISTORY]
            : [];
          sendResponse({
            ok: true,
            activeProxy,
            history,
            lastError: data[STORAGE_KEYS.LAST_ERROR] || "",
          });
          return;
        }
        case "ENABLE_PROXY": {
          const res = await enableProxy(message.payload);
          sendResponse(res);
          return;
        }
        case "DISABLE_PROXY": {
          const res = await disableProxy();
          sendResponse(res);
          return;
        }
        case "CHECK_IP": {
          const res = await checkExitIp();
          sendResponse(res);
          return;
        }
        case "REMOVE_HISTORY": {
          const res = await removeHistoryItem(message.id);
          sendResponse(res);
          return;
        }
        case "CLEAR_HISTORY": {
          const res = await clearHistory();
          sendResponse(res);
          return;
        }
        default:
          sendResponse({ ok: false, error: "未知指令" });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || "操作失败" });
    }
  })();
  return true;
});
