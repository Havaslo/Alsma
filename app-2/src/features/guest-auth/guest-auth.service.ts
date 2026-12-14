import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { HttpError } from "../../lib/http/http-error.js";
import { createLegalAcceptance } from "../../lib/legal/consent.js";
import type { GuestAuthRepository } from "./guest-auth.repository.js";
import type {
  CompleteProfileBody,
  LoginBody,
  VerifyCodeBody,
} from "./guest-auth.schemas.js";
import { sendVerificationEmail } from "./mail.client.js";

const hash = (value: string): string =>
  createHash("sha256").update(value).digest("hex");
const publicUser = (user: {
  bonusProgram: { balance: number; level: string } | null;
  bookings: Array<{
    cancellationAttemptedAt: Date | null;
    cancellationErrorCode: string | null;
    cancellationErrorMessage: string | null;
    cancellationReason: string | null;
    cancellationRequestedAt: Date | null;
    cancellationStatus: string;
    cancelledAt: Date | null;
    checkInDate: Date;
    checkOutDate: Date;
    contactComment: string | null;
    contactEmail: string | null;
    contactFirstName: string | null;
    contactLastName: string | null;
    contactPhone: string | null;
    provider?: string;
    providerBookingId?: string | null;
    providerPropertyId?: string | null;
    providerModifiedAt?: Date | null;
    providerSyncAttemptedAt?: Date | null;
    providerSyncedAt?: Date | null;
    epteraReservationId: string | null;
    epteraPaymentSyncAttemptedAt: Date | null;
    epteraPaymentSyncStatus: string;
    epteraPaymentSyncedAt: Date | null;
    epteraLastSyncedAt: Date | null;
    epteraRoomNumber: string | null;
    epteraStatus: string | null;
    epteraSyncAttemptedAt: Date | null;
    epteraSyncError: string | null;
    epteraSyncStatus: string;
    epteraSnapshot: unknown;
    guestsCount: number;
    guestList: unknown;
    id: string;
    paymentStatus: string;
    paymentMethod: string;
    paymentAmount: { toString(): string } | null;
    paymentDeadlineAt: Date | null;
    refundAmount: { toString(): string } | null;
    refundErrorCode: string | null;
    refundErrorMessage: string | null;
    refundId: string | null;
    refundRequestedAt: Date | null;
    refundStatus: string;
    refundedAt: Date | null;
    roomName: string;
    selectedOffer: unknown;
    status: string;
    totalAmount: { toString(): string } | null;
    voucherNumber: string | null;
  }>;
  serviceOrders: Array<{
    cancellationReason: string | null;
    cancellationRequestedAt: Date | null;
    cancellationStatus: string;
    cancelledAt: Date | null;
    id: string;
    paymentStatus: string | null;
    paymentError: string | null;
    paymentDeadlineAt: Date | null;
    refundError: string | null;
    refundStatus: string;
    refundedAt: Date | null;
    status: string;
    total: { toString(): string };
    currency: string;
    createdAt: Date;
    items: Array<{
      quantity: number;
      service: { name: string };
      variant: { name: string };
      booking: { startsAt: Date; status: string } | null;
    }>;
    paymentAttempts?: Array<{ confirmationUrl: string | null }>;
  }>;
  email: string | null;
  fullNameConfirmedAt: Date | null;
  fullName: string | null;
  id: string;
  phone: string;
}) => ({
  bonusProgram: user.bonusProgram,
  bookings: user.bookings.map((booking) => {
    const {
      cancellationAttemptedAt: _cancellationAttemptedAt,
      cancellationErrorCode: _cancellationErrorCode,
      cancellationErrorMessage: _cancellationErrorMessage,
      cancellationReason: _cancellationReason,
      cancellationRequestedAt,
      cancellationStatus,
      cancelledAt: _cancelledAt,
      epteraPaymentSyncAttemptedAt: _epteraPaymentSyncAttemptedAt,
      epteraPaymentSyncStatus: _epteraPaymentSyncStatus,
      epteraPaymentSyncedAt: _epteraPaymentSyncedAt,
      epteraSyncAttemptedAt: _epteraSyncAttemptedAt,
      epteraSyncError: _epteraSyncError,
      epteraSnapshot: _epteraSnapshot,
      paymentDeadlineAt: _paymentDeadlineAt,
      refundAmount: _refundAmount,
      refundErrorCode: _refundErrorCode,
      refundErrorMessage: _refundErrorMessage,
      refundId: _refundId,
      refundRequestedAt: _refundRequestedAt,
      refundStatus,
      refundedAt: _refundedAt,
      providerPropertyId: _providerPropertyId,
      providerModifiedAt: _providerModifiedAt,
      providerSyncAttemptedAt: _providerSyncAttemptedAt,
      ...publicBooking
    } = booking;
    return {
      ...publicBooking,
      cancellationRequestedAt,
      cancellationStatus,
      paymentAmount: booking.paymentAmount?.toString() ?? null,
      refundStatus,
      totalAmount: booking.totalAmount?.toString() ?? null,
    };
  }),
  serviceOrders: user.serviceOrders.map((order) => ({
    cancellationReason: order.cancellationReason,
    cancellationRequestedAt: order.cancellationRequestedAt,
    cancellationStatus: order.cancellationStatus,
    cancelledAt: order.cancelledAt,
    id: order.id,
    paymentError: order.paymentError,
    paymentDeadlineAt: order.paymentDeadlineAt,
    paymentStatus: order.paymentStatus ?? "pending",
    paymentUrl:
      order.status === "awaiting_payment"
        ? (order.paymentAttempts?.[0]?.confirmationUrl ?? null)
        : null,
    refundError: order.refundError,
    refundStatus: order.refundStatus,
    refundedAt: order.refundedAt,
    status: order.status,
    total: order.total.toString(),
    currency: order.currency,
    createdAt: order.createdAt,
    items: order.items.map((item) => ({
      quantity: item.quantity,
      serviceName: item.service.name,
      variantName: item.variant.name,
      booking: item.booking
        ? { startsAt: item.booking.startsAt, status: item.booking.status }
        : null,
    })),
  })),
  email: user.email,
  fullName: user.fullName,
  id: user.id,
  phone: user.phone,
  requiresNameCompletion: !user.fullName?.trim() || !user.fullNameConfirmedAt,
});

export const createGuestAuthService = (
  repository: GuestAuthRepository,
  mailRu: { readonly email?: string; readonly password?: string },
  syncUserBookings?: (userId: string) => Promise<void>,
  syncServiceOrders?: () => Promise<void>,
) => ({
  completeProfile: async (token: string, input: CompleteProfileBody) => {
    const session = await repository.findSession(hash(token));
    if (!session?.user)
      throw new HttpError(401, "SESSION_INVALID", "Сессия недействительна.");
    const user = await repository.completeProfile(
      session.user.id,
      input.fullName,
    );
    await syncUserBookings?.(session.user.id).catch(() => undefined);
    await syncServiceOrders?.().catch(() => undefined);
    const refreshed = await repository.findSession(hash(token));
    return publicUser(refreshed?.user ?? user);
  },
  me: async (token: string | null) => {
    if (!token) return { authenticated: false, guest: null };
    const session = await repository.findSession(hash(token));
    if (!session?.user) return { authenticated: false, guest: null };
    if (
      session.user.email &&
      session.createdAt instanceof Date &&
      session.phone === `email:${session.user.email.trim().toLowerCase()}`
    )
      await repository.restoreLegacyVerification({
        userId: session.user.id,
        email: session.user.email,
        sessionPhone: session.phone,
        sessionCreatedAt: session.createdAt,
      });
    await syncUserBookings?.(session.user.id).catch(() => undefined);
    await syncServiceOrders?.().catch(() => undefined);
    const refreshed = await repository.findSession(hash(token));
    return refreshed?.user
      ? { authenticated: true, guest: publicUser(refreshed.user) }
      : { authenticated: false, guest: null };
  },
  logout: async (token: string | null) => {
    if (token) await repository.revokeSession(hash(token));
    return { ok: true };
  },
  requestCode: async (input: LoginBody) => {
    const email = input.email.trim().toLowerCase();
    if (!mailRu.email || !mailRu.password)
      throw new HttpError(
        503,
        "EMAIL_NOT_CONFIGURED",
        "Подтверждение по почте временно недоступно.",
      );
    const recent = await repository.findRecentVerification(email);
    if (recent && Date.now() - recent.lastSentAt.getTime() < 60_000)
      throw new HttpError(
        429,
        "CODE_RESEND_TOO_SOON",
        "Новый код можно запросить через минуту.",
      );
    const code = String(randomInt(0, 10_000)).padStart(4, "0");
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const legalAcceptances = [
      createLegalAcceptance({
        action: "request_guest_login_code",
        pageUrl: input.legalAcceptance.pageUrl,
        purpose: "access_guest_account",
        type: "user_agreement",
      }),
    ];
    const verification = recent
      ? await repository.updateVerificationForResend(recent.id, {
          codeHash: hash(code),
          expiresAt,
          legalAcceptances,
        })
      : await repository.createVerification({
          codeHash: hash(code),
          email,
          expiresAt,
          legalAcceptances,
          messageId: randomUUID(),
        });
    try {
      await sendVerificationEmail(
        mailRu as { email: string; password: string },
        email,
        code,
        verification.messageId ?? verification.id,
      );
      const sent = await repository.markVerificationSent(verification.id);
      if (sent.count !== 1) throw new Error("Verification was already sent.");
    } catch {
      throw new HttpError(
        502,
        "EMAIL_SEND_FAILED",
        "Не удалось отправить код. Попробуйте ещё раз позже.",
      );
    }
    return { sent: true };
  },
  verifyCode: async (input: VerifyCodeBody) => {
    const email = input.email.trim().toLowerCase();
    const verification = await repository.findRecentVerification(email);
    if (
      !verification ||
      verification.expiresAt <= new Date() ||
      verification.attempts >= 5
    )
      throw new HttpError(401, "CODE_INVALID", "Код недействителен или истёк.");
    const attempt = await repository.incrementVerificationAttempts(
      verification.id,
    );
    if (attempt.count !== 1)
      throw new HttpError(401, "CODE_INVALID", "Код недействителен или истёк.");
    const expected = Buffer.from(verification.codeHash, "hex");
    const actual = Buffer.from(hash(input.code), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      throw new HttpError(401, "CODE_INVALID", "Код недействителен или истёк.");
    const consumed = await repository.consumeVerification(verification.id);
    if (consumed.count !== 1)
      throw new HttpError(401, "CODE_INVALID", "Код недействителен или истёк.");
    const technicalPhone = `email:${email}`;
    let user = await repository.findUserByEmail(email);
    user ??= await repository.findUserByPhone(technicalPhone);
    user ??= await repository.createUser({ email, phone: technicalPhone });
    await repository.markVerifiedOwner(verification.id, user.id);
    const token = randomBytes(32).toString("base64url");
    await repository.createSession({
      sessionHash: hash(token),
      sessionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
      phone: user.phone,
      userId: user.id,
    });
    const session = await repository.findSession(hash(token));
    if (!session?.user)
      throw new HttpError(
        500,
        "SESSION_CREATE_FAILED",
        "Не удалось создать сессию.",
      );
    return { authenticated: true, guest: publicUser(session.user), token };
  },
});

export type GuestAuthService = ReturnType<typeof createGuestAuthService>;
