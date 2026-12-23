#!/usr/bin/env node
"use strict";

/**
 * Zero-dependency unit tests for background.js state machine using Node's built-in vm.
 * Covers:
 *  1. ROTATE_PROXY order-preserving cycling across 3+ proxies (locks 12-21 Bug #1)
 *  2. SET_BYPASS_LIST saving empty [] persists [] in GET_STATE (locks 12-21 Bug #2 contract)
 *  3. sortAndTrimHistory pinned-first ordering, updatedAt desc, MAX_HISTORY=50 trimming
 *  4. IMPORT_PROXIES deduplication by id preserving label/pinned and accurate counts
 *  5. onAuthRequired non-proxy pass-through, credentials injection, cold-start hydration, retry cap -> cancel + error key
 *  6. ENABLE_PROXY / DISABLE_PROXY proxy settings & badge updates, UPDATE_HISTORY_META label trim & pin resort
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const EXT_DIR = path.resolve(__dirname, "..");

function clone(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

function createHarness(options = {}) {
  const store = clone(options.initialStorage || {});
  const proxySetCalls = [];
  let proxyClearCalls = 0;
  let currentProxyConfig = null;

  const badge = {
    text: "",
    color: "",
    title: "",
  };

  let onMessageListener = null;
  let onAuthRequiredListener = null;
  let onStartupListener = null;
  let onInstalledListener = null;

  let nowMs = options.startNowMs || 1_700_000_000_000;
  const FakeDate = class extends Date {
    constructor(...args) {
      if (args.length === 0) {
        super(nowMs);
      } else {
        super(...args);
      }
    }
    static now() {
      return nowMs;
    }
  };

  const chrome = {
    storage: {
      local: {
        async get(keys) {
          if (keys == null) {
            return clone(store);
          }
          if (typeof keys === "string") {
            return Object.prototype.hasOwnProperty.call(store, keys)
              ? { [keys]: clone(store[keys]) }
              : {};
          }
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) {
              if (Object.prototype.hasOwnProperty.call(store, k)) {
                out[k] = clone(store[k]);
              }
            }
            return out;
          }
          if (typeof keys === "object") {
            const out = {};
            for (const [k, defVal] of Object.entries(keys)) {
              out[k] = Object.prototype.hasOwnProperty.call(store, k)
                ? clone(store[k])
                : clone(defVal);
            }
            return out;
          }
          return {};
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            store[k] = clone(v);
          }
        },
      },
    },
    proxy: {
      settings: {
        async set(details) {
          proxySetCalls.push(clone(details));
          currentProxyConfig = clone(details.value);
        },
        async clear() {
          proxyClearCalls += 1;
          currentProxyConfig = null;
        },
      },
    },
    action: {
      async setBadgeText({ text }) {
        badge.text = text;
      },
      async setBadgeBackgroundColor({ color }) {
        badge.color = color;
      },
      async setTitle({ title }) {
        badge.title = title;
      },
    },
    webRequest: {
      onAuthRequired: {
        addListener(fn) {
          onAuthRequiredListener = fn;
        },
      },
    },
    runtime: {
      onStartup: {
        addListener(fn) {
          onStartupListener = fn;
        },
      },
      onInstalled: {
        addListener(fn) {
          onInstalledListener = fn;
        },
      },
      onMessage: {
        addListener(fn) {
          onMessageListener = fn;
        },
      },
      getURL(relPath) {
        return `chrome-extension://jadeswitch-test/${relPath}`;
      },
    },
    i18n: {
      getUILanguage() {
        return options.uiLanguage || "en";
      },
    },
  };

  async function fakeFetch(url) {
    const prefix = "chrome-extension://jadeswitch-test/";
    if (typeof url === "string" && url.startsWith(prefix)) {
      const rel = url.slice(prefix.length);
      const full = path.join(EXT_DIR, rel);
      if (!fs.existsSync(full)) {
        return { ok: false, status: 404, async json() { return {}; } };
      }
      const parsed = JSON.parse(fs.readFileSync(full, "utf8"));
      return { ok: true, status: 200, async json() { return parsed; } };
    }
    throw new Error(`Unexpected network fetch in unit test: ${url}`);
  }

  const sandbox = {
    chrome,
    console,
    fetch: fakeFetch,
    URL,
    AbortController,
    Date: FakeDate,
    setTimeout: (fn) => {
      const handle = global.setTimeout(fn, 0);
      return handle;
    },
    clearTimeout: (handle) => global.clearTimeout(handle),
    importScripts: (...files) => {
      for (const file of files) {
        const filePath = path.join(EXT_DIR, file);
        const code = fs.readFileSync(filePath, "utf8");
        vm.runInContext(code, ctx, { filename: filePath });
      }
    },
  };
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  const bgPath = path.join(EXT_DIR, "background.js");
  vm.runInContext(fs.readFileSync(bgPath, "utf8"), ctx, { filename: bgPath });

  assert.ok(typeof onMessageListener === "function", "background.js must register onMessage listener");
  assert.ok(typeof onAuthRequiredListener === "function", "background.js must register onAuthRequired listener");
  assert.ok(typeof onStartupListener === "function", "background.js must register onStartup listener");
  assert.ok(typeof onInstalledListener === "function", "background.js must register onInstalled listener");

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const keepOpen = onMessageListener(clone(message), {}, (resp) => {
        if (!settled) {
          settled = true;
          resolve(clone(resp));
        }
      });
      if (keepOpen !== true && !settled) {
        reject(new Error("onMessage listener did not return true for async sendResponse"));
      }
    });
  }

  function triggerAuth(details) {
    return new Promise((resolve) => {
      onAuthRequiredListener(clone(details), (result) => resolve(clone(result)));
    });
  }

  return {
    ctx,
    store,
    badge,
    proxySetCalls,
    getProxyClearCalls: () => proxyClearCalls,
    getCurrentProxyConfig: () => currentProxyConfig,
    advanceTime: (ms) => {
      nowMs += ms;
    },
    sendMessage,
    triggerAuth,
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// 1. ROTATE_PROXY strictly preserves order and cycles through 3+ proxies (locks Bug #1)
test("ROTATE_PROXY cycles 3+ proxies in strict order without reordering history", async () => {
  const h = createHarness();
  const r1 = await h.sendMessage({ type: "ENABLE_PROXY", payload: "10.0.0.1:8001:u1:p1" });
  h.advanceTime(1000);
  const r2 = await h.sendMessage({ type: "ENABLE_PROXY", payload: "10.0.0.2:8002:u2:p2" });
  h.advanceTime(1000);
  const r3 = await h.sendMessage({ type: "ENABLE_PROXY", payload: "10.0.0.3:8003:u3:p3" });
  assert.ok(r1.ok && r2.ok && r3.ok);

  // History order is newest-first: [P3, P2, P1], active is P3
  const expectedOrder = [
    "http://10.0.0.3:8003@u3",
    "http://10.0.0.2:8002@u2",
    "http://10.0.0.1:8001@u1",
  ];
  const initialState = await h.sendMessage({ type: "GET_STATE" });
  assert.deepEqual(initialState.history.map((x) => x.id), expectedOrder);
  assert.equal(initialState.activeProxy.id, expectedOrder[0]);

  // Rotate 5 times -> must visit P2, P1, P3, P2, P1 and NEVER alter history order
  const expectedSequence = [
    expectedOrder[1],
    expectedOrder[2],
    expectedOrder[0],
    expectedOrder[1],
    expectedOrder[2],
  ];
  for (const expectedId of expectedSequence) {
    h.advanceTime(5000);
    const rot = await h.sendMessage({ type: "ROTATE_PROXY" });
    assert.equal(rot.ok, true);
    assert.equal(rot.activeProxy.id, expectedId);
    assert.deepEqual(
      rot.history.map((x) => x.id),
      expectedOrder,
      "ROTATE_PROXY must preserve history order instead of bumping rotated item to top"
    );
  }
});

test("ROTATE_PROXY returns error when history is empty", async () => {
  const h = createHarness();
  const rot = await h.sendMessage({ type: "ROTATE_PROXY" });
  assert.equal(rot.ok, false);
  assert.ok(typeof rot.error === "string" && rot.error.length > 0);
});

// 2. SET_BYPASS_LIST saving empty [] persists [] instead of resetting to defaults (locks Bug #2 contract)
test("SET_BYPASS_LIST preserves explicit empty [] in GET_STATE and applies to active proxy", async () => {
  const h = createHarness();

  // Initially unset -> GET_STATE returns DEFAULT_BYPASS_LIST
  const before = await h.sendMessage({ type: "GET_STATE" });
  assert.equal(before.ok, true);
  assert.deepEqual(before.bypassList, ["localhost", "127.0.0.1", "[::1]", "<local>"]);
  assert.deepEqual(before.defaultBypassList, ["localhost", "127.0.0.1", "[::1]", "<local>"]);

  // Enable a proxy so we also verify live re-application
  await h.sendMessage({ type: "ENABLE_PROXY", payload: "10.0.0.9:8080" });
  assert.deepEqual(h.getCurrentProxyConfig().rules.bypassList, before.defaultBypassList);

  // Save empty bypass list
  const saveRes = await h.sendMessage({ type: "SET_BYPASS_LIST", bypassList: [] });
  assert.equal(saveRes.ok, true);
  assert.deepEqual(saveRes.bypassList, []);
  assert.deepEqual(h.getCurrentProxyConfig().rules.bypassList, []);

  // Subsequent GET_STATE must return [] (NOT defaultBypassList)
  const after = await h.sendMessage({ type: "GET_STATE" });
  assert.equal(after.ok, true);
  assert.deepEqual(after.bypassList, []);
  assert.deepEqual(after.defaultBypassList, ["localhost", "127.0.0.1", "[::1]", "<local>"]);

  // Verify sanitization trims whitespace and deduplicates entries
  const customRes = await h.sendMessage({
    type: "SET_BYPASS_LIST",
    bypassList: ["  *.internal  ", "", "localhost", "*.internal"],
  });
  assert.equal(customRes.ok, true);
  assert.deepEqual(customRes.bypassList, ["*.internal", "localhost"]);
});

// 3. sortAndTrimHistory: pinned first, updatedAt desc, trimmed to MAX_HISTORY=50
test("sortAndTrimHistory prioritizes pinned, sorts by updatedAt desc, and trims to 50", () => {
  const h = createHarness();
  const entries = [];
  for (let i = 1; i <= 55; i += 1) {
    entries.push({
      id: `http://10.0.0.${i}:8080@`,
      scheme: "http",
      host: `10.0.0.${i}`,
      port: 8080,
      pinned: i === 2 || i === 5,
      updatedAt: i * 100,
    });
  }

  const sorted = clone(h.ctx.sortAndTrimHistory(entries));
  assert.equal(sorted.length, 50);

  // Pinned items come first, sorted by updatedAt descending (5 before 2)
  assert.equal(sorted[0].host, "10.0.0.5");
  assert.equal(sorted[0].pinned, true);
  assert.equal(sorted[1].host, "10.0.0.2");
  assert.equal(sorted[1].pinned, true);

  // Unpinned items follow in descending updatedAt order (55 down to 8, skipping pinned)
  assert.equal(sorted[2].host, "10.0.0.55");
  assert.equal(sorted[2].pinned, false);
  assert.equal(sorted[49].host, "10.0.0.8");
  assert.equal(sorted.some((x) => x.host === "10.0.0.1"), false);
  assert.equal(sorted.some((x) => x.host === "10.0.0.7"), false);
});

// 4. IMPORT_PROXIES deduplicates by id, preserves existing label/pinned/meta, accurate counts
test("IMPORT_PROXIES deduplicates by id, preserves label/pinned/exit meta, and reports counts", async () => {
  const h = createHarness({
    initialStorage: {
      qp_proxy_history: [
        {
          id: "http://203.0.113.10:8080@alice",
          scheme: "http",
          host: "203.0.113.10",
          port: 8080,
          username: "alice",
          password: "old",
          raw: "203.0.113.10:8080:alice:old",
          label: "US-Primary",
          pinned: true,
          countryCode: "US",
          location: "US · New York",
          exitIp: "203.0.113.10",
          updatedAt: 1000,
        },
      ],
    },
  });

  const batch = [
    "# comment line",
    "203.0.113.10:8080:alice:newpass", // existing id -> updated
    "203.0.113.11:3128:bob:pw1",       // new -> added
    "invalid-proxy-line",              // invalid -> skipped
    "socks5://u:p@203.0.113.12:1080",  // socks5 auth unsupported -> skipped
    "203.0.113.13:8080",               // new -> added
  ].join("\n");

  const res = await h.sendMessage({ type: "IMPORT_PROXIES", text: batch });
  assert.equal(res.ok, true);
  assert.equal(res.addedCount, 2);
  assert.equal(res.updatedCount, 1);
  assert.equal(res.skippedCount, 2);
  assert.equal(res.errors.length, 2);
  assert.equal(res.history.length, 3);

  // Existing item kept label, pinned, location, exitIp while updating password/raw
  const updated = res.history.find((x) => x.id === "http://203.0.113.10:8080@alice");
  assert.ok(updated);
  assert.equal(updated.password, "newpass");
  assert.equal(updated.raw, "203.0.113.10:8080:alice:newpass");
  assert.equal(updated.label, "US-Primary");
  assert.equal(updated.pinned, true);
  assert.equal(updated.countryCode, "US");
  assert.equal(updated.location, "US · New York");
  assert.equal(updated.exitIp, "203.0.113.10");
  // Pinned item should be first
  assert.equal(res.history[0].id, updated.id);
});

// 5. onAuthRequired: non-proxy pass-through, credentials, retry limit -> cancel + error key
test("onAuthRequired ignores non-proxy requests, supplies credentials, and cancels after retry limit", async () => {
  const h = createHarness();
  await h.sendMessage({ type: "ENABLE_PROXY", payload: "203.0.113.20:8080:myuser:mypass" });

  // Non-proxy 401 -> pass through with empty object
  const nonProxyRes = await h.triggerAuth({ isProxy: false, requestId: "req-web-1" });
  assert.deepEqual(nonProxyRes, {});

  // Attempt 1 & 2 -> return proxy credentials
  const try1 = await h.triggerAuth({ isProxy: true, requestId: "req-proxy-1" });
  assert.deepEqual(try1, { authCredentials: { username: "myuser", password: "mypass" } });

  const try2 = await h.triggerAuth({ isProxy: true, requestId: "req-proxy-1" });
  assert.deepEqual(try2, { authCredentials: { username: "myuser", password: "mypass" } });
  assert.equal(h.store.qp_last_auth_error, "");

  // Attempt 3 (> 2) -> cancel request and record AUTH_ERROR_KEY
  const try3 = await h.triggerAuth({ isProxy: true, requestId: "req-proxy-1" });
  assert.deepEqual(try3, { cancel: true });

  // Allow microtask storage write to settle
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.store.qp_last_auth_error, "errAuthFailed");

  // GET_STATE translates AUTH_ERROR_KEY into localized message
  const st = await h.sendMessage({ type: "GET_STATE" });
  assert.ok(st.lastError.includes("407"), `Expected translated 407 error, got: ${st.lastError}`);
});

test("onAuthRequired hydrates active proxy from storage on cold worker wake-up", async () => {
  const storedProxy = {
    id: "http://203.0.113.30:8080@colduser",
    scheme: "http",
    host: "203.0.113.30",
    port: 8080,
    username: "colduser",
    password: "coldpass",
    raw: "203.0.113.30:8080:colduser:coldpass",
  };
  const h = createHarness({
    initialStorage: { qp_active_proxy: storedProxy },
  });

  // Immediately fire onAuthRequired before syncStateOnBoot finishes hydrating cache
  const res = await h.triggerAuth({ isProxy: true, requestId: "req-cold-1" });
  assert.deepEqual(res, { authCredentials: { username: "colduser", password: "coldpass" } });
});

// 6. Lifecycle & metadata helpers
test("DISABLE_PROXY clears proxy settings & badge, and UPDATE_HISTORY_META trims label & re-sorts on pin", async () => {
  const h = createHarness();
  await h.sendMessage({ type: "ENABLE_PROXY", payload: "10.1.1.1:8080" });
  assert.equal(h.badge.text, "ON");
  assert.ok(h.getCurrentProxyConfig() !== null);

  h.advanceTime(1000);
  await h.sendMessage({ type: "ENABLE_PROXY", payload: "10.1.1.2:8080" });

  // Pin older proxy with overlong label (> 40 chars)
  const longLabel = "A".repeat(60);
  const metaRes = await h.sendMessage({
    type: "UPDATE_HISTORY_META",
    id: "http://10.1.1.1:8080@",
    label: `  ${longLabel}  `,
    pinned: true,
  });
  assert.equal(metaRes.ok, true);
  assert.equal(metaRes.history[0].id, "http://10.1.1.1:8080@");
  assert.equal(metaRes.history[0].label.length, 40);
  assert.equal(metaRes.history[0].pinned, true);

  // Disable proxy
  const dis = await h.sendMessage({ type: "DISABLE_PROXY" });
  assert.equal(dis.ok, true);
  assert.equal(h.getCurrentProxyConfig(), null);
  assert.equal(h.getProxyClearCalls(), 1);
  assert.equal(h.badge.text, "");
});

async function main() {
  let passed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
    } catch (err) {
      console.error(`FAIL: ${name}`);
      throw err;
    }
  }
  console.log(`PASS: ${passed} background state-machine test cases passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
