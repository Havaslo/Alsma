import express from "express";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";

import type { Database } from "../../lib/database/database.js";
import { errorHandler } from "../../lib/http/error-handler.js";
import { createChatRouter } from "./chat.routes.js";

test("editing validates the payload and enforces guest/manager roles and admin permissions at HTTP boundary", async () => {
  let source = "Сайт";
  let permission = "dashboard.access";
  const edits: Array<{ author: string }> = [];
  const database = {
    client: {
      adminRequest: {
        findUnique: async () => ({ details: { source, chatMode: "manager" } }),
      },
      appSetting: { findUnique: async () => ({ value: { enabled: true } }) },
      adminSession: {
        findFirst: async ({ where }: { where: { tokenHash: string } }) =>
          where.tokenHash !==
          createHash("sha256").update("valid-session").digest("hex")
            ? null
            : {
                user: {
                  id: "admin",
                  displayName: "Admin",
                  email: "admin@example.test",
                  permissionOverrides: {},
                  role: { name: "test", permissions: [permission] },
                },
              },
      },
    },
  } as unknown as Database;
  const chat = {
    edit: async (input: { author: string }) => {
      edits.push(input);
      return { id: "edited" };
    },
  };
  const app = express();
  app.use(express.json());
  app.use(createChatRouter(database, chat as never, {} as never));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const body = {
    conversationId: "00000000-0000-4000-8000-000000000001",
    text: "2–4 января",
    expectedText: "2–4",
    expectedEditedAt: null,
    author: "manager",
  };
  const path = "/messages/00000000-0000-4000-8000-000000000002";
  const patch = (route: string, payload = body, token?: string) =>
    fetch(base + route, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
  try {
    assert.equal((await patch(path, { ...body, text: "" })).status, 400);
    assert.equal((await patch(path)).status, 200);
    assert.equal(edits[0]?.author, "guest");
    source = "VK";
    assert.equal((await patch(path)).status, 403);
    assert.equal((await patch("/admin" + path)).status, 401);
    assert.equal(
      (await patch("/admin" + path, body, "valid-session")).status,
      403,
    );
    permission = "requests.access";
    assert.equal(
      (
        await patch(
          "/admin" + path,
          { ...body, author: "guest" },
          "valid-session",
        )
      ).status,
      200,
    );
    assert.equal(edits[1]?.author, "manager");
    assert.equal(edits.length, 2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
