import assert from "node:assert/strict";
import test from "node:test";

import { amaziOutboundProxyUrl } from "./amazi-proxy.js";

test("Amazi outbound proxy base URL gains the request path", () => {
  assert.equal(
    amaziOutboundProxyUrl("https://gateway.amazi.pro"),
    "https://gateway.amazi.pro/v1/outbound-proxy",
  );
  assert.equal(
    amaziOutboundProxyUrl("https://gateway.amazi.pro/"),
    "https://gateway.amazi.pro/v1/outbound-proxy",
  );
});

test("Amazi outbound proxy URL keeps an existing request path", () => {
  assert.equal(
    amaziOutboundProxyUrl("https://gateway.amazi.pro/v1/outbound-proxy"),
    "https://gateway.amazi.pro/v1/outbound-proxy",
  );
});
