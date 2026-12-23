#!/usr/bin/env node
"use strict";

/**
 * Single source of truth for JadeSwitch Proxy static validation (zero dependencies).
 * Checks:
 *  1. manifest.json schema, semver, default_locale, and referenced files
 *  2. _locales/* key parity, non-empty values, extName <= 45, extDescription <= 132
 *  3. {var} placeholder parity across all locales vs en
 *  4. Code i18n reference integrity (manifest __MSG_*__, popup.html data-i18n*, JS t/tOr/ERROR_KEY_MAP)
 *  5. DOM ID integrity (popup.js getElementById -> popup.html id)
 *  6. Stale brand scan (no case-insensitive 'quickproxy' across extension files & locales)
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SUPPORTED_LOCALES } = require("../i18n.js");

const EXT_DIR = path.resolve(__dirname, "..");
const MAX_EXT_NAME_LEN = 45;
const MAX_EXT_DESC_LEN = 132;

function readText(relPath) {
  return fs.readFileSync(path.join(EXT_DIR, relPath), "utf8");
}

function readJson(relPath) {
  return JSON.parse(readText(relPath));
}

function extractPlaceholders(message) {
  const vars = [];
  const re = /\{(\w+)\}/g;
  let match;
  while ((match = re.exec(message)) !== null) {
    vars.push(match[1]);
  }
  return vars.sort();
}

function checkManifest() {
  const manifest = readJson("manifest.json");
  assert.equal(manifest.manifest_version, 3, "manifest_version must be 3");
  assert.ok(
    typeof manifest.name === "string" && manifest.name.trim().length > 0,
    "manifest.name must be a non-empty string"
  );
  assert.ok(
    typeof manifest.version === "string" && /^\d+\.\d+\.\d+$/.test(manifest.version),
    `manifest.version must be semver x.y.z, got ${JSON.stringify(manifest.version)}`
  );
  assert.equal(
    manifest.default_locale,
    "en",
    `manifest.default_locale must be "en", got ${JSON.stringify(manifest.default_locale)}`
  );

  const requiredFiles = [
    manifest.background && manifest.background.service_worker,
    manifest.action && manifest.action.default_popup,
    "proxy-parser.js",
    "i18n.js",
    "popup.js",
    "popup.css",
    ...Object.values(manifest.icons || {}),
    ...Object.values((manifest.action && manifest.action.default_icon) || {}),
  ].filter(Boolean);

  const uniqueFiles = Array.from(new Set(requiredFiles));
  for (const rel of uniqueFiles) {
    assert.ok(
      fs.existsSync(path.join(EXT_DIR, rel)),
      `Missing file referenced by manifest.json / extension: ${rel}`
    );
  }
  return { manifest, refCount: uniqueFiles.length };
}

function checkLocales() {
  const localesDir = path.join(EXT_DIR, "_locales");
  assert.ok(fs.existsSync(localesDir), "Missing _locales directory");

  const diskLocales = fs
    .readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const expectedLocales = [...SUPPORTED_LOCALES].sort();
  assert.deepEqual(
    diskLocales,
    expectedLocales,
    `_locales directories mismatch SUPPORTED_LOCALES (disk=${diskLocales.join(",")}, expected=${expectedLocales.join(",")})`
  );

  const enDict = readJson("_locales/en/messages.json");
  assert.ok(enDict && typeof enDict === "object" && !Array.isArray(enDict), "en messages must be an object");
  const enKeys = Object.keys(enDict).sort();
  assert.ok(enKeys.length > 0, "en messages must not be empty");

  const enPlaceholders = new Map();
  for (const key of enKeys) {
    const entry = enDict[key];
    assert.ok(
      entry && typeof entry === "object" && typeof entry.message === "string" && entry.message.trim().length > 0,
      `en.${key} must have a non-empty string "message"`
    );
    enPlaceholders.set(key, extractPlaceholders(entry.message));
  }

  for (const loc of SUPPORTED_LOCALES) {
    const relPath = `_locales/${loc}/messages.json`;
    const dict = readJson(relPath);
    assert.ok(dict && typeof dict === "object" && !Array.isArray(dict), `${relPath} must be an object`);

    const keys = Object.keys(dict).sort();
    const missing = enKeys.filter((k) => !Object.prototype.hasOwnProperty.call(dict, k));
    const extra = keys.filter((k) => !Object.prototype.hasOwnProperty.call(enDict, k));
    assert.ok(
      missing.length === 0 && extra.length === 0,
      `${relPath} key mismatch vs en (missing=[${missing.join(", ")}], extra=[${extra.join(", ")}])`
    );

    for (const key of enKeys) {
      const entry = dict[key];
      assert.ok(
        entry && typeof entry === "object" && typeof entry.message === "string" && entry.message.trim().length > 0,
        `${relPath}[${key}] must have a non-empty string "message"`
      );

      const placeholders = extractPlaceholders(entry.message);
      assert.deepEqual(
        placeholders,
        enPlaceholders.get(key),
        `${relPath}[${key}] placeholders mismatch vs en: got [${placeholders.join(", ")}], expected [${enPlaceholders.get(key).join(", ")}]`
      );
    }

    const extName = dict.extName.message;
    assert.ok(
      extName.length <= MAX_EXT_NAME_LEN,
      `${relPath}[extName] exceeds ${MAX_EXT_NAME_LEN} chars (${extName.length}): ${extName}`
    );

    const extDesc = dict.extDescription.message;
    assert.ok(
      extDesc.length <= MAX_EXT_DESC_LEN,
      `${relPath}[extDescription] exceeds ${MAX_EXT_DESC_LEN} chars (${extDesc.length}): ${extDesc}`
    );
  }

  return { enDict, localeCount: SUPPORTED_LOCALES.length, keyCount: enKeys.length };
}

function checkCodeI18nReferences(enDict) {
  const missing = [];
  const referenced = new Set();

  function verifyKey(key, source) {
    referenced.add(key);
    if (!Object.prototype.hasOwnProperty.call(enDict, key)) {
      missing.push(`${source}:${key}`);
    }
  }

  // 1. manifest.json __MSG_*__
  const manifestText = readText("manifest.json");
  let manifestHits = 0;
  for (const m of manifestText.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
    manifestHits += 1;
    verifyKey(m[1], "manifest.json");
  }
  assert.ok(manifestHits > 0, "Expected at least one __MSG_*__ reference in manifest.json");

  // 2. popup.html data-i18n*
  const popupHtml = readText("popup.html");
  let htmlHits = 0;
  for (const m of popupHtml.matchAll(/\bdata-i18n(?:-[a-z]+)?="([A-Za-z0-9_]+)"/g)) {
    htmlHits += 1;
    verifyKey(m[1], "popup.html");
  }
  assert.ok(htmlHits > 0, "Expected at least one data-i18n* attribute in popup.html");

  // 3. JS t(...), tOr(...), ERROR_KEY_MAP, AUTH_ERROR_KEY, fallbackKey args
  let jsHits = 0;
  for (const jsFile of ["background.js", "popup.js", "i18n.js"]) {
    const src = readText(jsFile);

    // Direct t("key"), JadeI18n.t("key"), tOr("key", ...)
    for (const m of src.matchAll(/(?:\b(?:JadeI18n\.)?t|\btOr)\(\s*(["'])([A-Za-z0-9_]+)\1/g)) {
      jsHits += 1;
      verifyKey(m[2], jsFile);
    }

    // Ternary t(cond ? "keyA" : "keyB")
    for (const m of src.matchAll(/\bt\(\s*[^?)]+\?\s*(["'])([A-Za-z0-9_]+)\1\s*:\s*(["'])([A-Za-z0-9_]+)\3/g)) {
      jsHits += 2;
      verifyKey(m[2], jsFile);
      verifyKey(m[4], jsFile);
    }

    // showError(err, "fallbackKey") / formatError(err, "fallbackKey")
    for (const m of src.matchAll(/\b(?:showError|formatError)\([^,\n]+,\s*(["'])([A-Za-z0-9_]+)\1\s*\)/g)) {
      jsHits += 1;
      verifyKey(m[2], jsFile);
    }

    // AUTH_ERROR_KEY = "..."
    for (const m of src.matchAll(/\bAUTH_ERROR_KEY\s*=\s*(["'])([A-Za-z0-9_]+)\1/g)) {
      jsHits += 1;
      verifyKey(m[2], jsFile);
    }

    // ERROR_KEY_MAP = { CODE: "errKey", ... }
    const mapMatch = src.match(/\bERROR_KEY_MAP\s*=\s*\{([\s\S]*?)\};/);
    if (mapMatch) {
      for (const entry of mapMatch[1].matchAll(/:\s*(["'])([A-Za-z0-9_]+)\1/g)) {
        jsHits += 1;
        verifyKey(entry[2], `${jsFile}:ERROR_KEY_MAP`);
      }
    }
  }
  assert.ok(jsHits > 0, "Expected JS i18n key references in background.js / popup.js / i18n.js");
  assert.equal(missing.length, 0, `Missing i18n keys referenced in code: ${missing.join(", ")}`);
  return referenced.size;
}

function checkDomIds() {
  const popupHtml = readText("popup.html");
  const popupJs = readText("popup.js");

  const htmlIds = new Set();
  for (const m of popupHtml.matchAll(/\bid="([^"]+)"/g)) {
    htmlIds.add(m[1]);
  }
  assert.ok(htmlIds.size > 0, "No id attributes found in popup.html");

  const jsIds = new Set();
  const missing = [];
  for (const m of popupJs.matchAll(/\bgetElementById\(\s*(["'])([^"']+)\1\s*\)/g)) {
    const id = m[2];
    jsIds.add(id);
    if (!htmlIds.has(id)) {
      missing.push(id);
    }
  }
  assert.ok(jsIds.size > 0, "No getElementById calls found in popup.js");
  assert.equal(
    missing.length,
    0,
    `DOM IDs referenced in popup.js missing from popup.html: ${missing.join(", ")}`
  );
  return jsIds.size;
}

function checkStaleBrand() {
  const files = [
    "manifest.json",
    "README.md",
    "PRIVACY.md",
    "background.js",
    "i18n.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "proxy-parser.js",
    ...SUPPORTED_LOCALES.map((loc) => `_locales/${loc}/messages.json`),
  ];

  const hits = [];
  for (const rel of files) {
    const fullPath = path.join(EXT_DIR, rel);
    assert.ok(fs.existsSync(fullPath), `Expected extension file missing for brand scan: ${rel}`);
    const lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (line.toLowerCase().includes("quickproxy")) {
        hits.push(`${rel}:${idx + 1}`);
      }
    });
  }
  assert.equal(hits.length, 0, `Stale brand 'QuickProxy' found: ${hits.join(", ")}`);
  return files.length;
}

function main() {
  const { manifest, refCount } = checkManifest();
  const { enDict, localeCount, keyCount } = checkLocales();
  const i18nRefCount = checkCodeI18nReferences(enDict);
  const domIdCount = checkDomIds();
  const brandFilesCount = checkStaleBrand();

  console.log(
    `OK: ${manifest.name} v${manifest.version} verified ` +
      `(${refCount} files, ${localeCount} locales x ${keyCount} keys, ` +
      `${i18nRefCount} i18n refs, ${domIdCount} DOM IDs, ${brandFilesCount} files brand-clean).`
  );
}

main();
