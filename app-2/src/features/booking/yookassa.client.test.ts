import assert from "node:assert/strict";
import { test } from "node:test";

import { createYooKassaClient } from "./yookassa.client.js";

test("receipt contacts use YooKassa phone format while retaining email and idempotency", async (t) => {
  const requests: { body: any; key: string }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      requests.push({
        body,
        key: (init.headers as Record<string, string>)["Idempotence-Key"]!,
      });
      const phone = body.receipt.customer.phone;
      // The provider rejects formatting characters as receipt.customer.phone.
      assert.ok(phone === undefined || /^[1-9]\d{6,14}$/u.test(phone));
      return Response.json({
        id: "payment-test",
        status: "pending",
        paid: false,
        amount: body.amount,
        confirmation: { confirmation_url: "https://payment.test/confirm" },
      });
    },
  );
  const client = createYooKassaClient({
    shopId: "test-shop",
    secretKey: "test-secret",
  });
  const cases = [
    ["+7 (999) 000-00-00", "79990000000"],
    ["8 (999) 000-00-00", "79990000000"],
    ["9990000000", "79990000000"],
    ["+49 151 23456789", "4915123456789"],
    ["not a phone", undefined],
  ] as const;
  for (const [phone, expected] of cases) {
    const result = await client.createPayment({
      amount: "600.00",
      currency: "RUB",
      description: "Test",
      idempotenceKey: "existing-attempt-key",
      returnUrl: "https://alsma.ru/spa",
      metadata: { serviceOrderId: "existing-order" },
      customer: { phone, email: "diagnostic@example.com", fullName: "Test" },
    });
    const sent = requests.at(-1)!;
    assert.equal(sent.body.receipt.customer.phone, expected);
    assert.equal(sent.body.receipt.customer.email, "diagnostic@example.com");
    assert.equal(sent.key, "existing-attempt-key");
    assert.deepEqual(sent.body.metadata, { serviceOrderId: "existing-order" });
    assert.equal(
      result.confirmation?.confirmation_url,
      "https://payment.test/confirm",
    );
  }
});
