#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const i18n = require("../i18n.js");
const { ProxyParseError, ERROR_CODES } = require("../proxy-parser.js");

let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
}

test("resolveLocale respects explicit supported preference", () => {
  for (const locale of i18n.SUPPORTED_LOCALES) {
    assert.equal(i18n.resolveLocale(locale, "fr-FR"), locale);
  }
});

test("resolveLocale maps browser UI languages for auto mode", () => {
  assert.equal(i18n.resolveLocale("auto", "zh-TW"), "zh_TW");
  assert.equal(i18n.resolveLocale("auto", "zh-HK"), "zh_TW");
  assert.equal(i18n.resolveLocale("auto", "zh-MO"), "zh_TW");
  assert.equal(i18n.resolveLocale("auto", "zh-Hant-TW"), "zh_TW");
  assert.equal(i18n.resolveLocale("auto", "zh-CN"), "zh_CN");
  assert.equal(i18n.resolveLocale("auto", "zh-SG"), "zh_CN");
  assert.equal(i18n.resolveLocale("auto", "zh"), "zh_CN");
  assert.equal(i18n.resolveLocale("auto", "pt-BR"), "pt_BR");
  assert.equal(i18n.resolveLocale("auto", "pt-PT"), "pt_BR");
  assert.equal(i18n.resolveLocale("auto", "ja-JP"), "ja");
  assert.equal(i18n.resolveLocale("auto", "ko"), "ko");
  assert.equal(i18n.resolveLocale("auto", "es-MX"), "es");
  assert.equal(i18n.resolveLocale("auto", "ru-RU"), "ru");
  assert.equal(i18n.resolveLocale("auto", "fr-FR"), "en");
  assert.equal(i18n.resolveLocale("unknown", "de-DE"), "en");
});

test("t() substitutes placeholders and falls back to en then key", () => {
  i18n.setMessagesForTest("en", {
    greeting: { message: "Added {added} items for {host}:{port}" },
    onlyEn: { message: "English fallback {count}" },
    errOperationFailed: { message: "Operation failed" },
  });
  i18n.setMessagesForTest("zh_CN", {
    greeting: { message: "已为 {host}:{port} 添加 {added} 项" },
  });
  i18n.setStateForTest("zh_CN", "zh_CN");

  assert.equal(
    i18n.t("greeting", { added: 0, host: "1.2.3.4", port: 8080 }),
    "已为 1.2.3.4:8080 添加 0 项"
  );
  assert.equal(i18n.t("onlyEn", { count: 3 }), "English fallback 3");
  assert.equal(i18n.t("missingKey"), "missingKey");
  assert.equal(
    i18n.t("greeting", { host: "1.2.3.4" }),
    "已为 1.2.3.4:{port} 添加 {added} 项"
  );
});

test("formatError translates all ProxyParseError codes and falls back cleanly", () => {
  i18n.setMessagesForTest("en", {
    errEmptyInput: { message: "EN empty" },
    errInvalidPortFormat: { message: "EN invalid port format" },
    errPortOutOfRange: { message: "EN port out of range" },
    errInvalidHost: { message: "EN invalid host" },
    errInvalidUrl: { message: "EN invalid url" },
    errUnsupportedScheme: { message: "EN unsupported scheme: {scheme}" },
    errMissingPort: { message: "EN missing port" },
    errUnrecognizedFormat: { message: "EN unrecognized format" },
    errSocks5AuthUnsupported: { message: "EN socks5 auth unsupported" },
    errOperationFailed: { message: "EN operation failed" },
  });
  i18n.setStateForTest("en", "en");

  const expected = {
    [ERROR_CODES.EMPTY_INPUT]: "EN empty",
    [ERROR_CODES.INVALID_PORT_FORMAT]: "EN invalid port format",
    [ERROR_CODES.PORT_OUT_OF_RANGE]: "EN port out of range",
    [ERROR_CODES.INVALID_HOST]: "EN invalid host",
    [ERROR_CODES.INVALID_URL]: "EN invalid url",
    [ERROR_CODES.UNSUPPORTED_SCHEME]: "EN unsupported scheme: ftp",
    [ERROR_CODES.MISSING_PORT]: "EN missing port",
    [ERROR_CODES.UNRECOGNIZED_FORMAT]: "EN unrecognized format",
    [ERROR_CODES.SOCKS5_AUTH_UNSUPPORTED]: "EN socks5 auth unsupported",
  };

  for (const [code, msg] of Object.entries(expected)) {
    const params = code === ERROR_CODES.UNSUPPORTED_SCHEME ? { scheme: "ftp" } : {};
    const err = new ProxyParseError(code, "default", params);
    assert.equal(i18n.formatError(err), msg);
  }

  assert.equal(i18n.formatError(new Error("Custom error")), "Custom error");
  assert.equal(i18n.formatError({}), "EN operation failed");
  assert.equal(i18n.formatError(null), "EN operation failed");
});

console.log(`PASS: ${passed} i18n test cases passed.`);
