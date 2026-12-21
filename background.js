/**
 * JadeSwitch Proxy - MV3 Service Worker
 * Manages browser-scoped proxy switching, silent proxy authentication,
 * history persistence, bypass rules, i18n, badge state, and exit IP verification.
 */
importScripts("proxy-parser.js", "i18n.js");

const STORAGE_KEYS = {
  ACTIVE: "qp_active_proxy",
  HISTORY: "qp_proxy_history",
  LAST_ERROR: "qp_last_auth_error",
  BYPASS_LIST: "qp_bypass_list",
  LANGUAGE: "qp_language",
};

const MAX_HISTORY = 50;
const MAX_LABEL_LEN = 40;
const DEFAULT_BYPASS_LIST = ["localhost", "127.0.0.1", "[::1]", "<local>"];
const AUTH_ERROR_KEY = "errAuthFailed";

let cachedActiveProxy = null;
let i18nReadyPromise = null;
const authAttempts = new Map();

function ensureI18n() {
  if (!i18nReadyPromise) {
    i18nReadyPromise = globalThis.JadeI18n.init().catch(() => ({
      language: "auto",
      resolvedLanguage: "en",
    }));
  }
  return i18nReadyPromise;
}

function tOr(key, fallback, params) {
  const val = globalThis.JadeI18n.t(key, params);
  return val === key ? fallback : val;
}

function translateLastError(rawErr) {
  if (!rawErr) return "";
  if (rawErr === AUTH_ERROR_KEY) {
    return globalThis.JadeI18n.t(AUTH_ERROR_KEY);
  }
  return rawErr;
}

function pruneAuthAttempts() {
  if (authAttempts.size > 100) {
    const keys = Array.from(authAttempts.keys()).slice(0, 50);
    for (const k of keys) authAttempts.delete(k);
  }
}

function sanitizeBypassList(list) {
  let rawItems;
  if (typeof list === "string") {
    rawItems = list.split(/[\r\n,]+/);
  } else if (Array.isArray(list)) {
    rawItems = list;
  } else {
    return [];
  }

  const seen = new Set();
  const result = [];
  for (const item of rawItems) {
    const clean = String(item || "").trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

async function getBypassList() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.BYPASS_LIST);
  if (data[STORAGE_KEYS.BYPASS_LIST] === undefined) {
    return [...DEFAULT_BYPASS_LIST];
  }
  return sanitizeBypassList(data[STORAGE_KEYS.BYPASS_LIST]);
}

function normalizeHistoryEntry(item) {
  return {
    id: item.id,
    scheme: item.scheme,
    host: item.host,
    port: item.port,
    username: item.username || "",
    password: item.password || "",
    raw: item.raw || globalThis.ProxyLineParser.formatRaw(item),
    label: typeof item.label === "string" ? item.label : "",
    pinned: Boolean(item.pinned),
    countryCode: item.countryCode || "",
    location: item.location || "",
    exitIp: item.exitIp || "",
    updatedAt: Number(item.updatedAt) || 0,
  };
}

function sortAndTrimHistory(history) {
  const normalized = (Array.isArray(history) ? history : []).map(
    normalizeHistoryEntry
  );
  normalized.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
  const pinned = normalized.filter((item) => item.pinned);
  const unpinned = normalized
    .filter((item) => !item.pinned)
    .slice(0, Math.max(0, MAX_HISTORY - pinned.length));
  return [...pinned, ...unpinned];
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
    const title = tOr(
      "badgeTitleOn",
      `JadeSwitch Proxy · ON (${proxy.host}:${proxy.port})`,
      { host: proxy.host, port: proxy.port }
    );
    chrome.action.setTitle({ title }).catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
    const title = tOr("badgeTitleOff", "JadeSwitch Proxy · OFF (Direct)");
    chrome.action.setTitle({ title }).catch(() => {});
  }
}

async function applyChromeProxy(proxy, bypassList) {
  const effectiveBypass =
    bypassList !== undefined ? bypassList : await getBypassList();
  const config = {
    mode: "fixed_servers",
    rules: {
      singleProxy: {
        scheme: proxy.scheme || "http",
        host: proxy.host,
        port: Number(proxy.port),
      },
      bypassList: effectiveBypass,
    },
  };
  await chrome.proxy.settings.set({ value: config, scope: "regular" });
}

async function upsertHistory(proxy, meta, options = {}) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = Array.isArray(data[STORAGE_KEYS.HISTORY])
    ? data[STORAGE_KEYS.HISTORY]
    : [];

  const existing = history.find((item) => item.id === proxy.id);
  const metaObj = typeof meta === "string" ? { location: meta } : meta || {};
  const preserveOrder = Boolean(options.preserveOrder && existing);
  const entry = {
    id: proxy.id,
    scheme: proxy.scheme,
    host: proxy.host,
    port: proxy.port,
    username: proxy.username || "",
    password: proxy.password || "",
    raw: proxy.raw || globalThis.ProxyLineParser.formatRaw(proxy),
    label:
      typeof metaObj.label === "string"
        ? metaObj.label
        : existing?.label || "",
    pinned:
      typeof metaObj.pinned === "boolean"
        ? metaObj.pinned
        : Boolean(existing?.pinned),
    countryCode: metaObj.countryCode || existing?.countryCode || "",
    location: metaObj.location || existing?.location || "",
    exitIp: metaObj.exitIp || existing?.exitIp || "",
    updatedAt: preserveOrder ? existing.updatedAt : Date.now(),
  };

  const next = sortAndTrimHistory([
    entry,
    ...history.filter((item) => item.id !== proxy.id),
  ]);
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  return next;
}

async function updateHistoryExitMeta(proxyId, exitMeta) {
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
        exitIp: exitMeta.exitIp || item.exitIp || "",
        countryCode: exitMeta.countryCode || item.countryCode || "",
        location: exitMeta.location || item.location || "",
      };
    }
    return item;
  });
  if (changed) {
    await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  }
  return next;
}

async function updateHistoryItemMeta(id, label, pinned) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = Array.isArray(data[STORAGE_KEYS.HISTORY])
    ? data[STORAGE_KEYS.HISTORY]
    : [];
  let changed = false;
  const mapped = history.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    const nextItem = { ...item };
    if (typeof label === "string") {
      nextItem.label = label.trim().slice(0, MAX_LABEL_LEN);
    }
    if (typeof pinned === "boolean") {
      nextItem.pinned = pinned;
    }
    return nextItem;
  });
  const next = sortAndTrimHistory(mapped);
  if (changed) {
    await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });
  }
  return { ok: true, history: next };
}

async function enableProxy(rawOrObj, options = {}) {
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
  const history = await upsertHistory(proxy, null, options);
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

async function rotateProxy() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = sortAndTrimHistory(data[STORAGE_KEYS.HISTORY]);
  if (history.length === 0) {
    return {
      ok: false,
      error: globalThis.JadeI18n.t("errNoProxiesToRotate"),
    };
  }
  const active = await getStoredActiveProxy();
  const currentIdx = active
    ? history.findIndex((item) => item.id === active.id)
    : -1;
  const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % history.length : 0;
  return enableProxy(history[nextIdx], { preserveOrder: true });
}

async function importProxies(text) {
  const { items, errors } = globalThis.ProxyLineParser.parseProxyBatch(text);
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const existingList = Array.isArray(data[STORAGE_KEYS.HISTORY])
    ? data[STORAGE_KEYS.HISTORY]
    : [];
  const byId = new Map(existingList.map((item) => [item.id, item]));

  let addedCount = 0;
  let updatedCount = 0;
  const baseTime = Date.now();

  items.forEach((proxy, idx) => {
    const existing = byId.get(proxy.id);
    if (existing) {
      updatedCount += 1;
    } else {
      addedCount += 1;
    }
    byId.set(proxy.id, {
      id: proxy.id,
      scheme: proxy.scheme,
      host: proxy.host,
      port: proxy.port,
      username: proxy.username || "",
      password: proxy.password || "",
      raw: proxy.raw || globalThis.ProxyLineParser.formatRaw(proxy),
      label: existing?.label || "",
      pinned: Boolean(existing?.pinned),
      countryCode: existing?.countryCode || "",
      location: existing?.location || "",
      exitIp: existing?.exitIp || "",
      updatedAt: baseTime - idx,
    });
  });

  const next = sortAndTrimHistory(Array.from(byId.values()));
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: next });

  return {
    ok: true,
    addedCount,
    updatedCount,
    skippedCount: errors.length,
    errors,
    history: next,
  };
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
  await ensureI18n();
  const t0 = Date.now();
  const active = await getStoredActiveProxy();

  const tiers = [
    {
      url: "https://ipinfo.io/json",
      timeoutMs: 9000,
      parse: (info) => ({
        ip: info.ip || "",
        countryCode: info.country || "",
        location: [info.country, info.city || info.region]
          .filter(Boolean)
          .join(" · "),
        org: info.org || "",
      }),
    },
    {
      url: "https://get.geojs.io/v1/ip/geo.json",
      timeoutMs: 8000,
      parse: (g) => ({
        ip: g.ip || "",
        countryCode: g.country_code || "",
        location: [g.country_code, g.city || g.region]
          .filter(Boolean)
          .join(" · "),
        org: g.organization_name || g.organization || "",
      }),
    },
    {
      url: "https://api.ipify.org?format=json",
      timeoutMs: 7000,
      parse: (info) => ({
        ip: info.ip || "",
        countryCode: "",
        location: "",
        org: "",
      }),
    },
  ];

  let lastErr = null;
  for (const tier of tiers) {
    try {
      const data = await fetchWithTimeout(tier.url, tier.timeoutMs);
      const parsed = tier.parse(data);
      if (!parsed.ip) {
        throw new Error("Empty IP response");
      }
      const latencyMs = Date.now() - t0;
      if (active) {
        await updateHistoryExitMeta(active.id, {
          exitIp: parsed.ip,
          countryCode: parsed.countryCode,
          location: parsed.location,
        });
      }
      return {
        ok: true,
        ip: parsed.ip,
        countryCode: parsed.countryCode,
        location: parsed.location,
        org: parsed.org,
        latencyMs,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  const errData = await chrome.storage.local.get(STORAGE_KEYS.LAST_ERROR);
  const authErr = translateLastError(errData[STORAGE_KEYS.LAST_ERROR] || "");
  if (authErr) {
    return { ok: false, error: authErr };
  }
  if (lastErr?.name === "AbortError") {
    return { ok: false, error: globalThis.JadeI18n.t("errTimeout") };
  }
  return {
    ok: false,
    error: globalThis.JadeI18n.t("errCheckFailed", {
      reason: lastErr?.message || globalThis.JadeI18n.t("errNetworkUnreachable"),
    }),
  };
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

    const reqId =
      details.requestId ||
      `${details.challenger?.host}:${details.challenger?.port}`;
    const tries = (authAttempts.get(reqId) || 0) + 1;
    authAttempts.set(reqId, tries);
    pruneAuthAttempts();

    if (tries > 2) {
      chrome.storage.local
        .set({ [STORAGE_KEYS.LAST_ERROR]: AUTH_ERROR_KEY })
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

// Restore proxy settings, i18n, and badge when browser starts or extension reloads
async function syncStateOnBoot() {
  await ensureI18n();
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
    await ensureI18n();
    try {
      switch (message?.type) {
        case "GET_STATE": {
          const data = await chrome.storage.local.get([
            STORAGE_KEYS.ACTIVE,
            STORAGE_KEYS.HISTORY,
            STORAGE_KEYS.LAST_ERROR,
            STORAGE_KEYS.BYPASS_LIST,
          ]);
          const activeProxy = data[STORAGE_KEYS.ACTIVE] || null;
          cachedActiveProxy = activeProxy;
          const history = sortAndTrimHistory(data[STORAGE_KEYS.HISTORY]);
          const bypassList =
            data[STORAGE_KEYS.BYPASS_LIST] === undefined
              ? [...DEFAULT_BYPASS_LIST]
              : sanitizeBypassList(data[STORAGE_KEYS.BYPASS_LIST]);
          sendResponse({
            ok: true,
            activeProxy,
            history,
            lastError: translateLastError(data[STORAGE_KEYS.LAST_ERROR] || ""),
            bypassList,
            defaultBypassList: [...DEFAULT_BYPASS_LIST],
            language: globalThis.JadeI18n.getLanguage(),
            resolvedLanguage: globalThis.JadeI18n.getResolvedLanguage(),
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
        case "ROTATE_PROXY": {
          const res = await rotateProxy();
          sendResponse(res);
          return;
        }
        case "IMPORT_PROXIES": {
          const res = await importProxies(message.text);
          sendResponse(res);
          return;
        }
        case "UPDATE_HISTORY_META": {
          const res = await updateHistoryItemMeta(
            message.id,
            message.label,
            message.pinned
          );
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
        case "SET_BYPASS_LIST": {
          const bypassList = sanitizeBypassList(message.bypassList);
          await chrome.storage.local.set({
            [STORAGE_KEYS.BYPASS_LIST]: bypassList,
          });
          const active = await getStoredActiveProxy();
          if (active) {
            await applyChromeProxy(active, bypassList);
          }
          sendResponse({ ok: true, bypassList });
          return;
        }
        case "SET_LANGUAGE": {
          const requested =
            typeof message.language === "string" &&
            globalThis.JadeI18n.SUPPORTED_LOCALES.includes(message.language)
              ? message.language
              : "auto";
          await chrome.storage.local.set({
            [STORAGE_KEYS.LANGUAGE]: requested,
          });
          const state = await globalThis.JadeI18n.init(requested);
          i18nReadyPromise = Promise.resolve(state);
          updateBadge(await getStoredActiveProxy());
          sendResponse({
            ok: true,
            language: state.language,
            resolvedLanguage: state.resolvedLanguage,
          });
          return;
        }
        default:
          sendResponse({
            ok: false,
            error: globalThis.JadeI18n.t("errUnknownCommand"),
          });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: globalThis.JadeI18n.formatError(err),
      });
    }
  })();
  return true;
});
