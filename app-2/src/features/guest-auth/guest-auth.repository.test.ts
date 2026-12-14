import assert from "node:assert/strict";
import test from "node:test";

import type { Database } from "../../lib/database/database.js";
import { createGuestAuthRepository } from "./guest-auth.repository.js";

test("confirms a profile name only while the confirmation marker is empty", async () => {
  const updateInputs: Array<{
    data: { fullName: string; fullNameConfirmedAt: Date };
    where: { fullNameConfirmedAt: null; id: string };
  }> = [];
  const profile = { id: "guest-1", fullName: "Иван Иванов" };
  const transaction = {
    guestUser: {
      findUniqueOrThrow: async () => profile,
      updateMany: async (input: (typeof updateInputs)[number]) => {
        updateInputs.push(input);
        return { count: 1 };
      },
    },
  };
  const database = {
    client: {
      $transaction: async (
        operation: (transactionClient: typeof transaction) => Promise<unknown>,
      ) => operation(transaction),
    },
  } as unknown as Database;

  const result = await createGuestAuthRepository(database).completeProfile(
    "guest-1",
    "Иван Иванов",
  );

  assert.strictEqual(result, profile);
  assert.equal(updateInputs.length, 1);
  const [updateInput] = updateInputs;
  assert.ok(updateInput);
  assert.deepEqual(updateInput.where, {
    fullNameConfirmedAt: null,
    id: "guest-1",
  });
  assert.equal(updateInput.data.fullName, "Иван Иванов");
  assert.ok(updateInput.data.fullNameConfirmedAt instanceof Date);
});

test("legacy email proof is restored only for one owner and a consumed OTP next to the session issue time", async () => {
  const updates: Array<Record<string, unknown>> = [];
  let users = [{ id: "guest-1" }];
  const database = {
    client: {
      guestUser: { findMany: async () => users },
      guestEmailVerification: {
        findFirst: async () => null,
        updateMany: async (value: Record<string, unknown>) => {
          updates.push(value);
          return { count: 1 };
        },
      },
    },
  } as unknown as Database;
  const repo = createGuestAuthRepository(database);
  const createdAt = new Date("2026-12-01T10:00:00Z");
  await repo.restoreLegacyVerification({
    userId: "guest-1",
    email: "guest@example.com",
    sessionPhone: "+79990000000",
    sessionCreatedAt: createdAt,
  });
  assert.equal(updates.length, 0);
  users = [{ id: "guest-1" }, { id: "guest-2" }];
  await repo.restoreLegacyVerification({
    userId: "guest-1",
    email: "guest@example.com",
    sessionPhone: "email:guest@example.com",
    sessionCreatedAt: createdAt,
  });
  assert.equal(updates.length, 0);
  users = [{ id: "guest-1" }];
  await repo.restoreLegacyVerification({
    userId: "guest-1",
    email: "guest@example.com",
    sessionPhone: "email:guest@example.com",
    sessionCreatedAt: createdAt,
  });
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0], {
    where: {
      userId: null,
      email: { equals: "guest@example.com", mode: "insensitive" },
      sentAt: { not: null },
      consumedAt: {
        gte: new Date("2026-12-01T09:59:00Z"),
        lte: new Date("2026-12-01T10:00:05Z"),
      },
    },
    data: { userId: "guest-1" },
  });
});
