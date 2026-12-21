#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const {
  parseProxyInput,
  parseProxyBatch,
  buildProxyId,
  formatRaw,
  maskProxyRaw,
  countryCodeToFlag,
  ProxyParseError,
  ERROR_CODES,
} = require("../proxy-parser.js");

let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
}

function assertParseError(fn, expectedCode, expectedParams) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ProxyParseError, `Expected ProxyParseError, got ${err}`);
    assert.equal(err.code, expectedCode);
    if (expectedParams) {
      assert.deepEqual(err.params, expectedParams);
    }
    return true;
  });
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

// 3. user:pass@host:port and host:port@user:pass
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

test("parses host:port@user:pass and host:port@user", () => {
  const res = parseProxyInput("203.0.113.10:8080@alice:sec:ret");
  assert.equal(res.scheme, "http");
  assert.equal(res.host, "203.0.113.10");
  assert.equal(res.port, 8080);
  assert.equal(res.username, "alice");
  assert.equal(res.password, "sec:ret");

  const userOnly = parseProxyInput("203.0.113.10:8080@alice");
  assert.equal(userOnly.host, "203.0.113.10");
  assert.equal(userOnly.port, 8080);
  assert.equal(userOnly.username, "alice");
  assert.equal(userOnly.password, "");
});

test("parses host:port:user@email.com:pass", () => {
  const res = parseProxyInput("203.0.113.10:8080:user@email.com:secret");
  assert.equal(res.scheme, "http");
  assert.equal(res.host, "203.0.113.10");
  assert.equal(res.port, 8080);
  assert.equal(res.username, "user@email.com");
  assert.equal(res.password, "secret");
});

// 4. Delimiter-separated formats
test("parses space, tab, comma, and semicolon separated formats", () => {
  const cases = [
    "203.0.113.10 8080 alice secret",
    "203.0.113.10\t8080\talice\tsecret",
    "203.0.113.10,8080,alice,secret",
    "203.0.113.10, 8080, alice, secret",
    "203.0.113.10;8080;alice;secret",
  ];
  for (const input of cases) {
    const res = parseProxyInput(input);
    assert.equal(res.host, "203.0.113.10");
    assert.equal(res.port, 8080);
    assert.equal(res.username, "alice");
    assert.equal(res.password, "secret");
  }

  const noAuth = parseProxyInput("203.0.113.10 3128");
  assert.equal(noAuth.host, "203.0.113.10");
  assert.equal(noAuth.port, 3128);
  assert.equal(noAuth.username, "");

  const commaNoAuth = parseProxyInput("203.0.113.10,3128");
  assert.equal(commaNoAuth.host, "203.0.113.10");
  assert.equal(commaNoAuth.port, 3128);
});

test("parses host:port user:pass (with colons in password)", () => {
  const res = parseProxyInput("203.0.113.10:8080 alice:p1:p2");
  assert.equal(res.host, "203.0.113.10");
  assert.equal(res.port, 8080);
  assert.equal(res.username, "alice");
  assert.equal(res.password, "p1:p2");
});

// 5. Full URLs (http / https / socks5 / socks5h)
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

// 6. Trimming wrapping quotes/braces/whitespace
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

// 7. Helper round-trip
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

// 8. maskProxyRaw
test("maskProxyRaw masks passwords and preserves passwordless or invalid values", () => {
  assert.equal(
    maskProxyRaw("203.0.113.10:8080:alice:supersecret"),
    "203.0.113.10:8080:alice:••••••••"
  );
  assert.equal(
    maskProxyRaw("https://u%401:secret@secure.example.com:8443"),
    "https://u%401:••••••••@secure.example.com:8443"
  );
  assert.equal(
    maskProxyRaw({
      scheme: "http",
      host: "1.2.3.4",
      port: 8080,
      username: "bob",
      password: "pw",
    }),
    "1.2.3.4:8080:bob:••••••••"
  );
  assert.equal(maskProxyRaw("127.0.0.1:18080"), "127.0.0.1:18080");
  assert.equal(maskProxyRaw("not-a-proxy"), "not-a-proxy");
  assert.equal(
    maskProxyRaw("onlyuser@203.0.113.10:3128"),
    "onlyuser@203.0.113.10:3128"
  );
});

// 9. parseProxyBatch
test("parseProxyBatch skips blanks/comments, deduplicates, and collects line errors", () => {
  const input = [
    "# Leading comment",
    "",
    "// Another comment",
    "203.0.113.10:8080:alice:oldpass",
    "bad-line",
    "203.0.113.11 3128 bob secret",
    "203.0.113.10:8080:alice:newpass",
    "socks5://u:p@203.0.113.12:1080",
  ].join("\n");

  const { items, errors } = parseProxyBatch(input);
  assert.equal(items.length, 2);
  assert.equal(items[0].id, "http://203.0.113.10:8080@alice");
  assert.equal(items[0].password, "newpass");
  assert.equal(items[1].id, "http://203.0.113.11:3128@bob");

  assert.equal(errors.length, 2);
  assert.equal(errors[0].line, 5);
  assert.equal(errors[0].raw, "bad-line");
  assert.equal(errors[0].code, ERROR_CODES.UNRECOGNIZED_FORMAT);
  assert.equal(errors[1].line, 8);
  assert.equal(errors[1].code, ERROR_CODES.SOCKS5_AUTH_UNSUPPORTED);
});

// 10. countryCodeToFlag
test("countryCodeToFlag converts valid ISO codes and rejects invalid inputs", () => {
  assert.equal(countryCodeToFlag("US"), "🇺🇸");
  assert.equal(countryCodeToFlag("jp"), "🇯🇵");
  assert.equal(countryCodeToFlag("Tw"), "🇹🇼");
  assert.equal(countryCodeToFlag(""), "");
  assert.equal(countryCodeToFlag("USA"), "");
  assert.equal(countryCodeToFlag("1A"), "");
  assert.equal(countryCodeToFlag(null), "");
});

// 11. Boundary & invalid cases with structured error codes
test("rejects empty or blank input", () => {
  assertParseError(() => parseProxyInput(""), ERROR_CODES.EMPTY_INPUT);
  assertParseError(() => parseProxyInput("   "), ERROR_CODES.EMPTY_INPUT);
  assertParseError(() => parseProxyInput(null), ERROR_CODES.EMPTY_INPUT);
});

test("rejects out-of-range or non-numeric ports", () => {
  assertParseError(() => parseProxyInput("203.0.113.10:0"), ERROR_CODES.PORT_OUT_OF_RANGE);
  assertParseError(() => parseProxyInput("203.0.113.10:65536"), ERROR_CODES.PORT_OUT_OF_RANGE);
  assertParseError(() => parseProxyInput("203.0.113.10:abc"), ERROR_CODES.INVALID_PORT_FORMAT);
  assertParseError(() => parseProxyInput("http://203.0.113.10"), ERROR_CODES.INVALID_PORT_FORMAT);
});

test("rejects invalid hostnames", () => {
  assertParseError(() => parseProxyInput("bad host:8080"), ERROR_CODES.INVALID_HOST);
  assertParseError(() => parseProxyInput("bad/host:8080"), ERROR_CODES.INVALID_HOST);
  assertParseError(() => parseProxyInput(":8080"), ERROR_CODES.INVALID_HOST);
});

test("rejects malformed formats and unsupported schemes", () => {
  assertParseError(() => parseProxyInput("203.0.113.10:8080:onlyuser"), ERROR_CODES.UNRECOGNIZED_FORMAT);
  assertParseError(() => parseProxyInput("user:pass@203.0.113.10"), ERROR_CODES.MISSING_PORT);
  assertParseError(() => parseProxyInput("ftp://203.0.113.10:21"), ERROR_CODES.UNSUPPORTED_SCHEME, {
    scheme: "ftp",
  });
  assertParseError(() => parseProxyInput("http://"), ERROR_CODES.INVALID_URL);
});

test("rejects authenticated socks5 proxies per Chromium MV3 limitation", () => {
  assertParseError(
    () => parseProxyInput("socks5://user:pass@203.0.113.10:1080"),
    ERROR_CODES.SOCKS5_AUTH_UNSUPPORTED
  );
  assertParseError(
    () => parseProxyInput("socks5h://user:pass@203.0.113.10:1080"),
    ERROR_CODES.SOCKS5_AUTH_UNSUPPORTED
  );
});

console.log(`PASS: ${passed} proxy-parser test cases passed.`);
