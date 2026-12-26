#!/usr/bin/env node
"use strict";

/**
 * Single source of truth for JadeSwitch Proxy static validation (zero dependencies).
 * Checks:
 *  1. manifest.json schema, semver, default_locale, and referenced files
 *  2. popup.html #footer-version text strictly equals v<manifest.version>
 *  3. _locales/* key parity, non-empty values, extName <= 45, extDescription <= 132
 *  4. {var} placeholder parity across all locales vs en
 *  5. Code i18n reference integrity (manifest __MSG_*__, popup.html data-i18n*, JS t/tOr/ERROR_KEY_MAP)
 *  6. JS t("key", { ... }) / tOr("key", fallback, { ... }) param keys parity vs en {var} placeholders
 *  7. DOM ID integrity (popup.js getElementById -> popup.html id)
 *  8. Stale brand scan (no case-insensitive 'quickproxy' across extension files & locales)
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

function checkFooterVersion(manifest) {
  const popupHtml = readText("popup.html");
  const match = popupHtml.match(
    /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*\bid=(["'])footer-version\2[^>]*>([\s\S]*?)<\/\1>/
  );
  assert.ok(match, 'Missing element with id="footer-version" in popup.html');
  const actual = match[3].trim();
  const expected = `v${manifest.version}`;
  assert.equal(
    actual,
    expected,
    `popup.html #footer-version text mismatch: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`
  );
}

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "else",
  "do",
  "yield",
  "await",
  "new",
]);

function canStartRegex(prevChar, prevWord) {
  return (
    !prevChar ||
    "([{:;,=!?&|^+-*%~<>".includes(prevChar) ||
    REGEX_PREV_KEYWORDS.has(prevWord)
  );
}

function skipString(src, start, quote) {
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return src.length;
}

function skipRegex(src, start) {
  let i = start + 1;
  let inClass = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      inClass = true;
    } else if (ch === "]") {
      inClass = false;
    } else if (ch === "/" && !inClass) {
      i += 1;
      while (i < src.length && /[a-z]/i.test(src[i])) {
        i += 1;
      }
      return i;
    } else if (ch === "\n") {
      return i;
    }
    i += 1;
  }
  return src.length;
}

function skipTemplate(src, start) {
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      return i + 1;
    }
    if (ch === "$" && src[i + 1] === "{") {
      i = skipBalanced(src, i + 1, "{", "}");
      continue;
    }
    i += 1;
  }
  return src.length;
}

function skipBalanced(src, openIdx, openChar, closeChar) {
  let i = openIdx + 1;
  let depth = 1;
  let prevChar = openChar;
  let prevWord = "";
  while (i < src.length && depth > 0) {
    const ch = src[i];
    const next = src[i + 1];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipString(src, i, ch);
      prevChar = ch;
      prevWord = "";
      continue;
    }
    if (ch === "`") {
      i = skipTemplate(src, i);
      prevChar = "`";
      prevWord = "";
      continue;
    }
    if (ch === "/" && canStartRegex(prevChar, prevWord)) {
      i = skipRegex(src, i);
      prevChar = "/";
      prevWord = "";
      continue;
    }
    if (ch === openChar) {
      depth += 1;
      prevChar = ch;
      prevWord = "";
      i += 1;
      continue;
    }
    if (ch === closeChar) {
      depth -= 1;
      prevChar = ch;
      prevWord = "";
      i += 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) {
        j += 1;
      }
      prevWord = src.slice(i, j);
      prevChar = src[j - 1];
      i = j;
      continue;
    }
    prevChar = ch;
    prevWord = "";
    i += 1;
  }
  return i;
}

function splitTopLevelCommas(str) {
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let prevChar = "";
  let prevWord = "";

  for (let i = 0; i < str.length; ) {
    const ch = str[i];
    const next = str[i + 1];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      const nl = str.indexOf("\n", i + 2);
      i = nl === -1 ? str.length : nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = str.indexOf("*/", i + 2);
      i = end === -1 ? str.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipString(str, i, ch);
      prevChar = ch;
      prevWord = "";
      continue;
    }
    if (ch === "`") {
      i = skipTemplate(str, i);
      prevChar = "`";
      prevWord = "";
      continue;
    }
    if (ch === "/" && canStartRegex(prevChar, prevWord)) {
      i = skipRegex(str, i);
      prevChar = "/";
      prevWord = "";
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth -= 1;
    else if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth -= 1;
    else if (ch === "," && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      parts.push(str.slice(start, i));
      start = i + 1;
      prevChar = ",";
      prevWord = "";
      i += 1;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < str.length && /[A-Za-z0-9_$]/.test(str[j])) {
        j += 1;
      }
      prevWord = str.slice(i, j);
      prevChar = str[j - 1];
      i = j;
      continue;
    }
    prevChar = ch;
    prevWord = "";
    i += 1;
  }
  parts.push(str.slice(start));
  return parts;
}

function stripOuterComments(raw) {
  let s = raw.trim();
  let changed = true;
  while (changed) {
    changed = false;
    if (s.startsWith("//")) {
      const nl = s.indexOf("\n");
      s = nl === -1 ? "" : s.slice(nl + 1).trim();
      changed = true;
    } else if (s.startsWith("/*")) {
      const end = s.indexOf("*/");
      s = end === -1 ? "" : s.slice(end + 2).trim();
      changed = true;
    } else if (s.endsWith("*/")) {
      const start = s.lastIndexOf("/*");
      if (start !== -1) {
        s = s.slice(0, start).trim();
        changed = true;
      }
    }
  }
  return s;
}

function extractObjectLiteralKeys(objSrc) {
  const inner = objSrc.slice(1, -1);
  const entries = splitTopLevelCommas(inner);
  const keys = [];
  let hasDynamic = false;

  for (const rawEntry of entries) {
    const entry = stripOuterComments(rawEntry);
    if (!entry) continue;
    if (entry.startsWith("...")) {
      hasDynamic = true;
      continue;
    }
    const quotedMatch = entry.match(/^(["'])([A-Za-z0-9_]+)\1\s*:/);
    if (quotedMatch) {
      keys.push(quotedMatch[2]);
      continue;
    }
    const identMatch = entry.match(/^([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*(?::|=|$))/);
    if (identMatch) {
      keys.push(identMatch[1]);
      continue;
    }
    hasDynamic = true;
  }

  return { keys: Array.from(new Set(keys)).sort(), hasDynamic };
}

function collectI18nCalls(src, fileName) {
  const calls = [];
  let line = 1;
  let prevChar = "";
  let prevWord = "";
  let prevDotWord = "";

  const advanceLineCount = (from, to) => {
    for (let k = from; k < to; k += 1) {
      if (src[k] === "\n") line += 1;
    }
  };

  for (let i = 0; i < src.length; ) {
    const ch = src[i];
    const next = src[i + 1];

    if (/\s/.test(ch)) {
      if (ch === "\n") line += 1;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      const nl = src.indexOf("\n", i + 2);
      const end = nl === -1 ? src.length : nl + 1;
      advanceLineCount(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && next === "*") {
      const close = src.indexOf("*/", i + 2);
      const end = close === -1 ? src.length : close + 2;
      advanceLineCount(i, end);
      i = end;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = skipString(src, i, ch);
      advanceLineCount(i, end);
      prevChar = ch;
      prevWord = "";
      prevDotWord = "";
      i = end;
      continue;
    }
    if (ch === "`") {
      const end = skipTemplate(src, i);
      advanceLineCount(i, end);
      prevChar = "`";
      prevWord = "";
      prevDotWord = "";
      i = end;
      continue;
    }
    if (ch === "/" && canStartRegex(prevChar, prevWord)) {
      const end = skipRegex(src, i);
      advanceLineCount(i, end);
      prevChar = "/";
      prevWord = "";
      prevDotWord = "";
      i = end;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) {
        j += 1;
      }
      const word = src.slice(i, j);
      let k = j;
      while (k < src.length && /\s/.test(src[k])) {
        k += 1;
      }

      const isDirectCall =
        (word === "t" || word === "tOr") &&
        src[k] === "(" &&
        prevWord !== "function" &&
        prevChar !== ".";
      const isJadeI18nCall =
        word === "t" &&
        src[k] === "(" &&
        prevChar === "." &&
        prevDotWord === "JadeI18n";

      if (isDirectCall || isJadeI18nCall) {
        const closeEnd = skipBalanced(src, k, "(", ")");
        const argsSrc = src.slice(k + 1, closeEnd - 1);
        const args = argsSrc.trim() ? splitTopLevelCommas(argsSrc) : [];
        if (args.length > 0) {
          const firstArg = stripOuterComments(args[0]);
          const keyMatch = firstArg.match(/^(["'])([A-Za-z0-9_]+)\1$/);
          if (keyMatch) {
            const paramsIdx = word === "tOr" ? 2 : 1;
            let hasParamsArg = false;
            let paramsLiteralKeys = null;
            let hasDynamic = false;
            if (args.length > paramsIdx) {
              const rawParams = stripOuterComments(args[paramsIdx]);
              if (rawParams) {
                hasParamsArg = true;
                if (rawParams.startsWith("{") && rawParams.endsWith("}")) {
                  const parsed = extractObjectLiteralKeys(rawParams);
                  paramsLiteralKeys = parsed.keys;
                  hasDynamic = parsed.hasDynamic;
                }
              }
            }
            calls.push({
              fileName,
              line,
              fnName: isJadeI18nCall ? "JadeI18n.t" : word,
              key: keyMatch[2],
              hasParamsArg,
              paramsLiteralKeys,
              hasDynamic,
            });
          }
        }
      }

      prevWord = word;
      prevChar = src[j - 1];
      prevDotWord = "";
      i = j;
      continue;
    }

    if (ch === ".") {
      prevDotWord = prevWord;
      prevChar = ".";
      prevWord = "";
      i += 1;
      continue;
    }

    prevChar = ch;
    prevWord = "";
    prevDotWord = "";
    i += 1;
  }

  return calls;
}

function checkI18nCallParams(enDict, sources) {
  const fileSources = sources || {
    "background.js": readText("background.js"),
    "popup.js": readText("popup.js"),
    "i18n.js": readText("i18n.js"),
  };

  let paramObjectChecks = 0;
  for (const [fileName, src] of Object.entries(fileSources)) {
    const calls = collectI18nCalls(src, fileName);
    for (const call of calls) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(enDict, call.key),
        `${call.fileName}:${call.line} references unknown i18n key ${JSON.stringify(call.key)}`
      );
      const expectedVars = Array.from(
        new Set(extractPlaceholders(enDict[call.key].message))
      ).sort();

      if (call.paramsLiteralKeys !== null && !call.hasDynamic) {
        paramObjectChecks += 1;
        assert.deepEqual(
          call.paramsLiteralKeys,
          expectedVars,
          `${call.fileName}:${call.line} ${call.fnName}(${JSON.stringify(call.key)}, {...}) param keys mismatch vs _locales/en/messages.json: got [${call.paramsLiteralKeys.join(", ")}], expected [${expectedVars.join(", ")}]`
        );
      } else if (!call.hasParamsArg && expectedVars.length > 0) {
        assert.fail(
          `${call.fileName}:${call.line} ${call.fnName}(${JSON.stringify(call.key)}) is missing required placeholder params [${expectedVars.join(", ")}]`
        );
      }
    }
  }

  assert.ok(
    paramObjectChecks > 0,
    "Expected at least one parameterized t/tOr call with an object literal"
  );
  return paramObjectChecks;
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
  checkFooterVersion(manifest);
  const { enDict, localeCount, keyCount } = checkLocales();
  const i18nRefCount = checkCodeI18nReferences(enDict);
  const paramCallCount = checkI18nCallParams(enDict);
  const domIdCount = checkDomIds();
  const brandFilesCount = checkStaleBrand();

  console.log(
    `OK: ${manifest.name} v${manifest.version} verified ` +
      `(${refCount} files, footer v${manifest.version}, ${localeCount} locales x ${keyCount} keys, ` +
      `${i18nRefCount} i18n refs, ${paramCallCount} param calls, ${domIdCount} DOM IDs, ${brandFilesCount} files brand-clean).`
  );
}

if (require.main === module) {
  main();
} else {
  module.exports = {
    checkFooterVersion,
    checkI18nCallParams,
    collectI18nCalls,
    extractObjectLiteralKeys,
    extractPlaceholders,
  };
}
