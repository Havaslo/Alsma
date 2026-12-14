import assert from "node:assert/strict";
import test from "node:test";

import type { GuestAuthRepository } from "./guest-auth.repository.js";
import { createGuestAuthService } from "./guest-auth.service.js";

const readProfile = (fullNameConfirmedAt: Date | null) => {
  const repository = {
    findSession: async () => ({
      user: {
        bonusProgram: null,
        bookings: [],
        email: "guest@example.com",
        fullName: "Иван Иванов",
        fullNameConfirmedAt,
        id: "guest-1",
        phone: "email:guest@example.com",
        serviceOrders: [],
      },
    }),
  } as unknown as GuestAuthRepository;

  return createGuestAuthService(repository, {}).me("session-token");
};

test("requires existing named profiles to review their name once", async () => {
  const unconfirmed = await readProfile(null);
  const confirmed = await readProfile(new Date());

  assert.equal(unconfirmed.guest?.fullName, "Иван Иванов");
  assert.equal(unconfirmed.guest?.requiresNameCompletion, true);
  assert.equal(confirmed.guest?.requiresNameCompletion, false);
});

test("only successful email OTP verification associates ownership proof with the authenticated user", async () => {
  const { createHash } = await import("node:crypto");
  const marked: string[][] = [];
  const user = {
    id: "guest-1",
    email: "guest@example.com",
    phone: "email:guest@example.com",
    fullName: "Гость",
    fullNameConfirmedAt: new Date(),
    bonusProgram: null,
    bookings: [],
    serviceOrders: [],
  };
  const repository = {
    findRecentVerification: async () => ({
      id: "verification-1",
      codeHash: createHash("sha256").update("1234").digest("hex"),
      attempts: 0,
      expiresAt: new Date(Date.now() + 600000),
    }),
    incrementVerificationAttempts: async () => ({ count: 1 }),
    consumeVerification: async () => ({ count: 1 }),
    findUserByEmail: async () => user,
    markVerifiedOwner: async (id: string, userId: string) => {
      marked.push([id, userId]);
    },
    createSession: async () => ({}),
    findSession: async () => ({ user }),
  } as unknown as GuestAuthRepository;
  const auth = createGuestAuthService(repository, {});
  await assert.rejects(
    auth.verifyCode({ email: "guest@example.com", code: "0000" }),
    { code: "CODE_INVALID" },
  );
  assert.deepEqual(marked, []);
  const result = await auth.verifyCode({
    email: " GUEST@example.com ",
    code: "1234",
  });
  assert.equal(result.guest.id, "guest-1");
  assert.deepEqual(marked, [["verification-1", "guest-1"]]);
});
