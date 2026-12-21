/**
 * JadeSwitch Proxy - Lightweight shared i18n runtime.
 * Works in popup window, MV3 service worker (importScripts), and Node.js (require).
 */
(function (root) {
  "use strict";

  const SUPPORTED_LOCALES = [
    "en",
    "zh_CN",
    "zh_TW",
    "ja",
    "ko",
    "es",
    "pt_BR",
    "ru",
  ];

  const LOCALE_LABELS = {
    auto: "Auto",
    en: "English",
    zh_CN: "简体中文",
    zh_TW: "繁體中文",
    ja: "日本語",
    ko: "한국어",
    es: "Español",
    pt_BR: "Português",
    ru: "Русский",
  };

  const STORAGE_KEY = "qp_language";

  const ERROR_KEY_MAP = {
    EMPTY_INPUT: "errEmptyInput",
    INVALID_PORT_FORMAT: "errInvalidPortFormat",
    PORT_OUT_OF_RANGE: "errPortOutOfRange",
    INVALID_HOST: "errInvalidHost",
    INVALID_URL: "errInvalidUrl",
    UNSUPPORTED_SCHEME: "errUnsupportedScheme",
    MISSING_PORT: "errMissingPort",
    UNRECOGNIZED_FORMAT: "errUnrecognizedFormat",
    SOCKS5_AUTH_UNSUPPORTED: "errSocks5AuthUnsupported",
  };

  const messageCache = new Map();
  const inflightLoads = new Map();

  let currentPref = "auto";
  let currentResolved = "en";

  function getBrowserUiLanguage() {
    try {
      if (
        typeof chrome !== "undefined" &&
        chrome.i18n &&
        typeof chrome.i18n.getUILanguage === "function"
      ) {
        return chrome.i18n.getUILanguage();
      }
    } catch {}
    return "en";
  }

  function resolveLocale(pref, uiLang) {
    if (pref && SUPPORTED_LOCALES.includes(pref)) {
      return pref;
    }

    const rawLang =
      uiLang !== undefined && uiLang !== null && String(uiLang).trim() !== ""
        ? String(uiLang)
        : getBrowserUiLanguage();
    const norm = String(rawLang || "en").trim().replace(/-/g, "_").toLowerCase();

    if (
      norm === "zh_tw" ||
      norm === "zh_hk" ||
      norm === "zh_mo" ||
      norm.startsWith("zh_tw_") ||
      norm.startsWith("zh_hk_") ||
      norm.startsWith("zh_mo_") ||
      norm.startsWith("zh_hant")
    ) {
      return "zh_TW";
    }
    if (norm.startsWith("zh")) return "zh_CN";
    if (norm.startsWith("pt")) return "pt_BR";
    if (norm.startsWith("ja")) return "ja";
    if (norm.startsWith("ko")) return "ko";
    if (norm.startsWith("es")) return "es";
    if (norm.startsWith("ru")) return "ru";
    return "en";
  }

  async function fetchLocaleDict(locale) {
    if (messageCache.has(locale)) {
      return messageCache.get(locale);
    }
    if (inflightLoads.has(locale)) {
      return inflightLoads.get(locale);
    }

    const promise = (async () => {
      if (
        typeof chrome !== "undefined" &&
        chrome.runtime &&
        typeof chrome.runtime.getURL === "function" &&
        typeof fetch === "function"
      ) {
        const url = chrome.runtime.getURL(`_locales/${locale}/messages.json`);
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`Failed to load locale ${locale}: HTTP ${res.status}`);
        }
        const dict = await res.json();
        messageCache.set(locale, dict && typeof dict === "object" ? dict : {});
        return messageCache.get(locale);
      }
      return messageCache.get(locale) || {};
    })()
      .catch(() => ({}))
      .finally(() => {
        inflightLoads.delete(locale);
      });

    inflightLoads.set(locale, promise);
    return promise;
  }

  async function loadMessages(locale) {
    const target = SUPPORTED_LOCALES.includes(locale) ? locale : "en";
    if (target !== "en") {
      const [dict] = await Promise.all([
        fetchLocaleDict(target),
        fetchLocaleDict("en"),
      ]);
      return dict;
    }
    return fetchLocaleDict("en");
  }

  async function init(pref) {
    let nextPref = pref;
    if (nextPref === undefined || nextPref === null || nextPref === "") {
      nextPref = "auto";
      try {
        if (
          typeof chrome !== "undefined" &&
          chrome.storage &&
          chrome.storage.local &&
          typeof chrome.storage.local.get === "function"
        ) {
          const data = await chrome.storage.local.get(STORAGE_KEY);
          if (typeof data?.[STORAGE_KEY] === "string" && data[STORAGE_KEY]) {
            nextPref = data[STORAGE_KEY];
          }
        }
      } catch {}
    }

    currentPref = SUPPORTED_LOCALES.includes(nextPref) ? nextPref : "auto";
    currentResolved = resolveLocale(currentPref);
    await loadMessages(currentResolved);

    return {
      language: currentPref,
      resolvedLanguage: currentResolved,
    };
  }

  function t(key, params) {
    const currentDict = messageCache.get(currentResolved);
    const enDict = messageCache.get("en");
    const template =
      (currentDict && currentDict[key] && typeof currentDict[key].message === "string"
        ? currentDict[key].message
        : undefined) ??
      (enDict && enDict[key] && typeof enDict[key].message === "string"
        ? enDict[key].message
        : undefined) ??
      key;

    if (!params || typeof params !== "object") {
      return template;
    }

    return template.replace(/\{(\w+)\}/g, (match, name) => {
      if (
        Object.prototype.hasOwnProperty.call(params, name) &&
        params[name] !== undefined &&
        params[name] !== null
      ) {
        return String(params[name]);
      }
      return match;
    });
  }

  function formatError(err) {
    if (
      err &&
      typeof err.code === "string" &&
      Object.prototype.hasOwnProperty.call(ERROR_KEY_MAP, err.code)
    ) {
      return t(ERROR_KEY_MAP[err.code], err.params);
    }
    if (typeof err === "string" && err) {
      return err;
    }
    return err?.message || t("errOperationFailed");
  }

  function applyToDocument(doc) {
    const target = doc || (typeof document !== "undefined" ? document : null);
    if (!target || typeof target.querySelectorAll !== "function") {
      return;
    }

    for (const el of target.querySelectorAll("[data-i18n]")) {
      el.textContent = t(el.dataset.i18n);
    }
    for (const el of target.querySelectorAll("[data-i18n-placeholder]")) {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    }
    for (const el of target.querySelectorAll("[data-i18n-title]")) {
      el.title = t(el.dataset.i18nTitle);
    }
    for (const el of target.querySelectorAll("[data-i18n-aria]")) {
      el.setAttribute("aria-label", t(el.dataset.i18nAria));
    }
    if (target.documentElement) {
      target.documentElement.lang = currentResolved.replace("_", "-");
    }
  }

  function setMessagesForTest(locale, dict) {
    messageCache.set(locale, dict && typeof dict === "object" ? dict : {});
  }

  function setStateForTest(pref, resolved) {
    currentPref = pref || "auto";
    currentResolved = resolved || resolveLocale(currentPref);
  }

  const api = {
    SUPPORTED_LOCALES,
    LOCALE_LABELS,
    STORAGE_KEY,
    resolveLocale,
    loadMessages,
    init,
    t,
    formatError,
    applyToDocument,
    getLanguage: () => currentPref,
    getResolvedLanguage: () => currentResolved,
    setMessagesForTest,
    setStateForTest,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.JadeI18n = api;
})(typeof globalThis !== "undefined" ? globalThis : self);
