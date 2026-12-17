#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const {
  parseProxyInput,
  buildProxyId,
  formatRaw,
} = require("../proxy-parser.js");

let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
}

// 1. host:port:user:pass (including colon inside password)
test("parses host:port:user:pass", () => {
  const res = parseProxyInput("203.0.113.10:8080:alice:secret123");
  assert.deepEqual(res, {
    scheme: "http",
    host: "203.0.113.10",
    port: 8080,
    username: "alice",
    password: "secret123",
    id: "http://203.0.113.10:8080@alice",
    raw: "203.0.113.10:8080:alice:secret123",
  });
});

test("preserves colons in password for host:port:user:pass", () => {
  const res = parseProxyInput("203.0.113.10:8080:alice:pass:with:colons");
  assert.equal(res.username, "alice");
  assert.equal(res.password, "pass:with:colons");
  assert.equal(res.raw, "203.0.113.10:8080:alice:pass:with:colons");
});

// 2. host:port (no auth)
test("parses host:port without credentials", () => {
  const res = parseProxyInput("127.0.0.1:18080");
  assert.equal(res.scheme, "http");
  assert.equal(res.host, "127.0.0.1");
  assert.equal(res.port, 18080);
  assert.equal(res.username, "");
  assert.equal(res.password, "");
  assert.equal(res.id, "http://127.0.0.1:18080@");
  assert.equal(res.raw, "127.0.0.1:18080");
});

// 3. user:pass@host:port
test("parses user:pass@host:port", () => {
  const res = parseProxyInput("myuser:myp@ss@proxy.example.com:3128");
  assert.equal(res.scheme, "http");
  assert.equal(res.host, "proxy.example.com");
  assert.equal(res.port, 3128);
  assert.equal(res.username, "myuser");
  assert.equal(res.password, "myp@ss");
});

test("parses user@host:port without password", () => {
  const res = parseProxyInput("onlyuser@203.0.113.10:3128");
  assert.equal(res.username, "onlyuser");
  assert.equal(res.password, "");
  assert.equal(res.host, "203.0.113.10");
  assert.equal(res.port, 3128);
});

// 4. Full URLs (http / https / socks5 / socks5h)
test("parses http URL with percent-encoded credentials", () => {
  const res = parseProxyInput("http://u%401:p%3A2@203.0.113.10:8080");
  assert.equal(res.scheme, "http");
  assert.equal(res.host, "203.0.113.10");
  assert.equal(res.port, 8080);
  assert.equal(res.username, "u@1");
  assert.equal(res.password, "p:2");
});

test("parses https URL and formats raw with encoded credentials", () => {
  const res = parseProxyInput("https://bob:s%2Fp@secure.example.com:8443");
  assert.equal(res.scheme, "https");
  assert.equal(res.host, "secure.example.com");
  assert.equal(res.port, 8443);
  assert.equal(res.username, "bob");
  assert.equal(res.password, "s/p");
  assert.equal(res.raw, "https://bob:s%2Fp@secure.example.com:8443");
  assert.deepEqual(parseProxyInput(res.raw), res);
});

test("parses passwordless socks5 and normalizes socks5h", () => {
  const s5 = parseProxyInput("socks5://203.0.113.10:1080");
  assert.equal(s5.scheme, "socks5");
  assert.equal(s5.host, "203.0.113.10");
  assert.equal(s5.port, 1080);
  assert.equal(s5.raw, "socks5://203.0.113.10:1080");

  const s5h = parseProxyInput("socks5h://203.0.113.10:1080");
  assert.equal(s5h.scheme, "socks5");
  assert.equal(s5h.id, buildProxyId(s5));
});

// 5. Trimming wrapping quotes/braces/whitespace
test("strips wrapping quotes, braces, brackets, and spaces", () => {
  const cases = [
    '  "203.0.113.10:8080:u:p"  ',
    "{203.0.113.10:8080:u:p}",
    "[203.0.113.10:8080:u:p]",
    "(`203.0.113.10:8080:u:p`)",
  ];
  for (const input of cases) {
    const res = parseProxyInput(input);
    assert.equal(res.host, "203.0.113.10");
    assert.equal(res.port, 8080);
    assert.equal(res.username, "u");
    assert.equal(res.password, "p");
  }
});

// 6. Helper round-trip
test("formatRaw and buildProxyId handle all schemes", () => {
  assert.equal(
    formatRaw({ scheme: "http", host: "1.2.3.4", port: 80, username: "", password: "" }),
    "1.2.3.4:80"
  );
  assert.equal(
    formatRaw({ scheme: "https", host: "1.2.3.4", port: 443, username: "", password: "" }),
    "https://1.2.3.4:443"
  );
  assert.equal(
    buildProxyId({ scheme: "http", host: "1.2.3.4", port: 8080 }),
    "http://1.2.3.4:8080@"
  );
});

// 7. Boundary & invalid cases
test("rejects empty or blank input", () => {
  assert.throws(() => parseProxyInput(""), /请输入代理地址/);
  assert.throws(() => parseProxyInput("   "), /请输入代理地址/);
  assert.throws(() => parseProxyInput(null), /请输入代理地址/);
});

test("rejects out-of-range or non-numeric ports", () => {
  assert.throws(() => parseProxyInput("203.0.113.10:0"), /端口/);
  assert.throws(() => parseProxyInput("203.0.113.10:65536"), /端口/);
  assert.throws(() => parseProxyInput("203.0.113.10:abc"), /端口/);
  assert.throws(() => parseProxyInput("http://203.0.113.10"), /端口/);
});

test("rejects invalid hostnames", () => {
  assert.throws(() => parseProxyInput("bad host:8080"), /主机地址/);
  assert.throws(() => parseProxyInput("bad/host:8080"), /主机地址/);
  assert.throws(() => parseProxyInput(":8080"), /主机地址/);
});

test("rejects malformed formats and unsupported schemes", () => {
  assert.throws(() => parseProxyInput("203.0.113.10:8080:onlyuser"), /格式无法识别/);
  assert.throws(() => parseProxyInput("user:pass@203.0.113.10"), /缺少端口号/);
  assert.throws(() => parseProxyInput("ftp://203.0.113.10:21"), /不支持的协议/);
  assert.throws(() => parseProxyInput("http://"), /URL 格式无效/);
});

test("rejects authenticated socks5 proxies per Chromium MV3 limitation", () => {
  assert.throws(() => parseProxyInput("socks5://user:pass@203.0.113.10:1080"), /SOCKS5/);
  assert.throws(() => parseProxyInput("socks5h://user:pass@203.0.113.10:1080"), /SOCKS5/);
});

console.log(`PASS: ${passed} proxy-parser test cases passed.`);
