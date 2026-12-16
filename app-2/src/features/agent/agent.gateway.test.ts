import assert from "node:assert/strict";
import test from "node:test";

import { createAgentGatewayClient } from "./agent.gateway.js";

test("current Amazi Gateway uses Responses and reads message output after reasoning items", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://gateway.amazi.pro/v1/openai/responses");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.instructions, "Return JSON");
    assert.equal(body.input, "Ответ верни в JSON.\n\n2–4 января");
    assert.equal(body.store, false);
    assert.deepEqual(body.text, { format: { type: "json_object" } });
    return Response.json({
      output: [
        { type: "reasoning", summary: [] },
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: '{"action":"answer","answer":"Ответ"}',
            },
          ],
        },
      ],
    });
  };
  try {
    const gateway = createAgentGatewayClient({
      apiKey: "test-key",
      baseUrl: "https://gateway.amazi.pro/v1/openai/",
      logger: { warn() {} } as never,
    });
    assert.equal(
      await gateway({ instructions: "Return JSON", input: "2–4 января" }),
      '{"action":"answer","answer":"Ответ"}',
    );
    assert.equal(gateway.status().lastFailure, null);
    assert.ok(gateway.status().lastSuccessAt);
  } finally {
    globalThis.fetch = original;
  }
});

test("provider authentication failures are not retried and diagnostics contain no prompt or key", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json(
      { error: { code: "invalid_api_key", message: "test-secret" } },
      { status: 401, headers: { "x-request-id": "request-1" } },
    );
  };
  try {
    const gateway = createAgentGatewayClient({
      apiKey: "test-secret",
      baseUrl: "https://gateway.amazi.pro/v1/openai",
      logger: { warn() {} } as never,
    });
    assert.equal(
      await gateway({ instructions: "JSON", input: "private guest input" }),
      null,
    );
    assert.equal(calls, 1);
    assert.deepEqual(gateway.status().lastFailure, {
      httpStatus: 401,
      code: "invalid_api_key",
      requestId: "request-1",
    });
    assert.doesNotMatch(
      JSON.stringify(gateway.status()),
      /test-secret|private guest input/u,
    );
  } finally {
    globalThis.fetch = original;
  }
});
