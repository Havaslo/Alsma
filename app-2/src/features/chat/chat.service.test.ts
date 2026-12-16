import assert from "node:assert/strict";
import test from "node:test";

import type { Database } from "../../lib/database/database.js";
import { createChatService } from "./chat.service.js";

const harness = (
  source = "Сайт",
  author = "guest",
  externalId: string | null = null,
) => {
  let message = {
    id: "message-1",
    conversationId: "conversation-1",
    author,
    externalId,
    text: "2–4",
    bookingUrl: null,
    createdAt: new Date("2026-12-16T10:00:00Z"),
    editedAt: null as Date | null,
  };
  let details = {
    source,
    chatMode: "manager",
    legalAcceptances: ["kept"],
    bookingContext: { adults: 2 },
    availabilityOffers: ["old"],
  };
  let description = message.text;
  const client = {
    adminRequest: {
      findUnique: async () => ({ details }),
      update: async ({ data }: any) => {
        details = data.details ?? details;
        description = data.description ?? description;
      },
    },
    chatMessage: {
      updateMany: async ({ where, data }: any) => {
        const matches = Object.entries(where).every(([key, value]) => {
          const existing = message[key as keyof typeof message];
          return existing instanceof Date && value instanceof Date
            ? existing.getTime() === value.getTime()
            : existing === value;
        });
        if (!matches) return { count: 0 };
        message = { ...message, ...data };
        return { count: 1 };
      },
      findUniqueOrThrow: async () => message,
      findFirst: async () => message,
    },
  };
  const service = createChatService({
    client: { ...client, $transaction: async (run: any) => run(client) },
  } as unknown as Database);
  return { service, details: () => details, description: () => description };
};
const input = {
  conversationId: "conversation-1",
  id: "message-1",
  author: "guest" as const,
  text: "2–4 января",
  expectedText: "2–4",
  expectedEditedAt: null,
};

test("editing updates the same message and live subscribers, preserves manager control and resets obsolete quotes", async () => {
  const h = harness();
  const events: unknown[] = [];
  const unsubscribe = h.service.subscribe(input.conversationId, (event) =>
    events.push(event),
  );
  try {
    const edited = await h.service.edit(input);
    assert.equal(edited.id, input.id);
    assert.equal(edited.text, input.text);
    assert.ok(edited.editedAt);
    assert.equal(events.length, 1);
    assert.equal(h.description(), input.text);
    assert.equal(h.details().chatMode, "manager");
    assert.deepEqual(h.details().legalAcceptances, ["kept"]);
    assert.deepEqual(h.details().availabilityOffers, []);
    assert.equal(h.details().bookingContext, null);
    await assert.rejects(h.service.edit({ ...input, text: "старое окно" }), {
      code: "CHAT_EDIT_CONFLICT",
    });
  } finally {
    unsubscribe();
  }
});

test("a guest cannot edit a manager message or a message in a different conversation", async () => {
  await assert.rejects(harness("Сайт", "manager").service.edit(input), {
    code: "CHAT_EDIT_CONFLICT",
  });
  await assert.rejects(
    harness().service.edit({ ...input, conversationId: "other-conversation" }),
    { code: "CHAT_EDIT_CONFLICT" },
  );
});

test("external and imported messages cannot be rewritten as website messages", async () => {
  await assert.rejects(harness("VK").service.edit(input), {
    code: "CHAT_EDIT_DENIED",
  });
  await assert.rejects(
    harness("Сайт", "guest", "external-message").service.edit(input),
    { code: "CHAT_EDIT_CONFLICT" },
  );
});

test("manager corrections require the manager role and retain booking state", async () => {
  const h = harness("Сайт", "manager");
  const edited = await h.service.edit({ ...input, author: "manager" });
  assert.equal(edited.author, "manager");
  assert.deepEqual(h.details().bookingContext, { adults: 2 });
});
