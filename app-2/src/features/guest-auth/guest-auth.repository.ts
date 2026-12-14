import type { Database } from "../../lib/database/database.js";
import { createLegalAcceptance } from "../../lib/legal/consent.js";

const guestInclude = {
  bonusProgram: true,
  bookings: { orderBy: { checkInDate: "desc" as const } },
  serviceOrders: {
    orderBy: { createdAt: "desc" as const },
    include: {
      items: { include: { service: true, variant: true, booking: true } },
      paymentAttempts: { orderBy: { createdAt: "desc" as const } },
    },
  },
} as const;

export const createGuestAuthRepository = (database: Database) => ({
  createVerification: (input: {
    email: string;
    codeHash: string;
    expiresAt: Date;
    legalAcceptances: ReturnType<typeof createLegalAcceptance>[];
    messageId: string;
    userId?: string;
  }) => database.client.guestEmailVerification.create({ data: input }),
  updateVerificationForResend: (
    id: string,
    input: {
      codeHash: string;
      expiresAt: Date;
      legalAcceptances: ReturnType<typeof createLegalAcceptance>[];
    },
  ) =>
    database.client.guestEmailVerification.update({
      where: { id },
      data: {
        attempts: 0,
        codeHash: input.codeHash,
        expiresAt: input.expiresAt,
        lastSentAt: new Date(),
        legalAcceptances: input.legalAcceptances,
        sentAt: null,
      },
    }),
  markVerificationSent: (id: string) =>
    database.client.guestEmailVerification.updateMany({
      where: { id, consumedAt: null, sentAt: null },
      data: { sentAt: new Date() },
    }),
  findRecentVerification: (email: string) =>
    database.client.guestEmailVerification.findFirst({
      where: { email, consumedAt: null },
      orderBy: { createdAt: "desc" },
    }),
  findUserById: (id: string) =>
    database.client.guestUser.findUnique({ where: { id } }),
  consumeVerification: (id: string) =>
    database.client.guestEmailVerification.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
  incrementVerificationAttempts: (id: string) =>
    database.client.guestEmailVerification.updateMany({
      where: { id, consumedAt: null, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    }),
  completeProfile: (userId: string, fullName: string) =>
    database.client.$transaction(async (transaction) => {
      await transaction.guestUser.updateMany({
        data: { fullName, fullNameConfirmedAt: new Date() },
        where: { fullNameConfirmedAt: null, id: userId },
      });
      return transaction.guestUser.findUniqueOrThrow({
        include: guestInclude,
        where: { id: userId },
      });
    }),
  markVerifiedOwner: (verificationId: string, userId: string) =>
    database.client.guestEmailVerification.update({
      where: { id: verificationId },
      data: { userId },
    }),
  restoreLegacyVerification: async (input: {
    userId: string;
    email: string;
    sessionPhone: string;
    sessionCreatedAt: Date;
  }) => {
    const email = input.email.trim().toLowerCase();
    // Historical email-login sessions carry this technical phone. A phone-based
    // session or an edited profile email must not be used as evidence.
    if (
      input.sessionPhone !== `email:${email}` ||
      !Number.isFinite(input.sessionCreatedAt.getTime())
    )
      return;
    const existing = await database.client.guestEmailVerification.findFirst({
      where: {
        userId: input.userId,
        email: { equals: email, mode: "insensitive" },
        consumedAt: { not: null },
        sentAt: { not: null },
      },
      select: { id: true },
    });
    if (existing) return;
    const users = await database.client.guestUser.findMany({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
      take: 2,
    });
    if (users.length !== 1 || users[0]?.id !== input.userId) return;
    // Only the successfully consumed OTP adjacent to this issued session is
    // eligible. Never reuse arbitrary old email proofs or another user's proof.
    await database.client.guestEmailVerification.updateMany({
      where: {
        userId: null,
        email: { equals: email, mode: "insensitive" },
        sentAt: { not: null },
        consumedAt: {
          gte: new Date(input.sessionCreatedAt.getTime() - 60_000),
          lte: new Date(input.sessionCreatedAt.getTime() + 5_000),
        },
      },
      data: { userId: input.userId },
    });
  },
  createSession: (input: {
    phone: string;
    sessionHash: string;
    sessionExpiresAt: Date;
    userId: string;
  }) =>
    database.client.guestLoginCode.create({
      data: {
        codeHash: input.sessionHash,
        consumedAt: new Date(),
        expiresAt: input.sessionExpiresAt,
        phone: input.phone,
        userId: input.userId,
      },
    }),
  createUser: (input: { email?: string; phone: string }) =>
    database.client.guestUser.create({ data: input }),
  findSession: (tokenHash: string) =>
    database.client.guestLoginCode.findFirst({
      include: { user: { include: guestInclude } },
      where: {
        codeHash: tokenHash,
        consumedAt: { not: null },
        expiresAt: { gt: new Date() },
      },
    }),
  revokeSession: (tokenHash: string) =>
    database.client.guestLoginCode.deleteMany({
      where: { codeHash: tokenHash, consumedAt: { not: null } },
    }),
  findUserByEmail: (email: string) =>
    database.client.guestUser.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
    }),
  findUserByPhone: (phone: string) =>
    database.client.guestUser.findUnique({ where: { phone } }),
});

export type GuestAuthRepository = ReturnType<typeof createGuestAuthRepository>;
