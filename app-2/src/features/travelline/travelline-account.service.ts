import { createHash } from "node:crypto";
import type { Logger } from "pino";
import { z } from "zod";

import type { Database } from "../../lib/database/database.js";
import { HttpError } from "../../lib/http/http-error.js";
import {
  type TravelLineService,
  travelLineBookingSnapshot,
} from "./travelline.service.js";

const emailSchema = z.email();
const normalizeEmail = (email: string) => email.trim().toLowerCase();
const emailHash = (email: string) =>
  createHash("sha256").update(normalizeEmail(email)).digest("hex");
const indexSchema = z.object({
  number: z.string(),
  emailHashes: z.array(z.string()),
});
const stateSchema = z.object({
  continueToken: z.string().optional(),
  since: z.string().optional(),
  startedAt: z.string(),
});
const cardCacheSchema = z.object({
  source: z.enum(["pms", "booking"]).default("pms"),
  emailHash: z.string(),
  syncedAt: z.string(),
  cards: z.array(
    z.object({ programId: z.string().nullable(), cardNumber: z.string() }),
  ),
});

export const travelLineBookingCards = (raw: unknown) => {
  const parsed = z
    .object({
      guaranteeInfo: z
        .object({
          loyalty: z
            .object({
              cards: z.array(
                z.object({
                  loyaltySystemId: z.string().nullish(),
                  cardNumber: z.string().min(1).max(100).nullish(),
                }),
              ),
            })
            .nullish(),
        })
        .nullish(),
    })
    .safeParse(raw);
  return parsed.success
    ? (parsed.data.guaranteeInfo?.loyalty?.cards ?? []).flatMap((card) =>
        card.cardNumber
          ? [
              {
                programId: card.loyaltySystemId ?? null,
                cardNumber: card.cardNumber,
              },
            ]
          : [],
      )
    : [];
};

// Match the booker from PMS, never occupants, names, browser events or supplied contact details.
export const travelLineOwnerEmails = (
  owner:
    { emails?: Array<{ address?: string | null }> | null } | null | undefined,
) => [
  ...new Set(
    (owner?.emails ?? []).flatMap(({ address }) => {
      const parsed = emailSchema.safeParse(normalizeEmail(address ?? ""));
      return parsed.success ? [parsed.data] : [];
    }),
  ),
];

export const createTravelLineAccountService = (
  database: Database,
  service: TravelLineService,
  logger: Logger,
) => {
  const enabled = Boolean(
    service.enabled && service.client && service.configuration.pmsEnabled,
  );
  const propertyId = service.configuration.propertyId ?? "";
  const indexPrefix = `travelline.account.index.v1.${propertyId}.`;
  const cardsPrefix = `travelline.account.cards.v1.${propertyId}.`;
  const stateKey = `travelline.account.cursor.v1.${propertyId}`;
  let discovering: Promise<void> | undefined;
  let nextDiscoveryAt = 0;
  const syncing = new Map<string, Promise<void>>();
  const refreshed = new Map<string, number>();
  const positions = new Map<string, string>();

  const save = async (key: string, value: object) => {
    const data = JSON.parse(JSON.stringify(value));
    await database.client.appSetting.upsert({
      where: { key },
      create: { key, value: data },
      update: { value: data },
    });
  };
  const verifiedEmail = async (userId: string): Promise<string | null> => {
    const user = await database.client.guestUser.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const parsed = emailSchema.safeParse(normalizeEmail(user?.email ?? ""));
    if (!parsed.success) return null;
    const email = parsed.data;
    // Old sessions are not treated as proof; a successful emailed OTP records userId.
    const verification = await database.client.guestEmailVerification.findFirst(
      {
        where: {
          userId,
          email: { equals: email, mode: "insensitive" },
          consumedAt: { not: null },
          sentAt: { not: null },
        },
        select: { id: true },
      },
    );
    if (!verification) return null;
    const users = await database.client.guestUser.findMany({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
      take: 2,
    });
    return users.length === 1 && users[0]?.id === userId ? email : null;
  };
  const resolveUser = async (emails: string[]) => {
    if (!emails.length) return null;
    const users = await database.client.guestUser.findMany({
      where: {
        OR: emails.map((email) => ({
          email: { equals: email, mode: "insensitive" as const },
        })),
      },
      select: { id: true },
      take: 2,
    });
    if (users.length !== 1) return null;
    const email = await verifiedEmail(users[0]!.id);
    return email && emails.includes(email)
      ? { userId: users[0]!.id, email }
      : null;
  };
  const unavailable = () =>
    new HttpError(
      409,
      "TRAVELLINE_OWNERSHIP_NOT_VERIFIED",
      "Не удалось подтвердить принадлежность брони. Войдите по почте заказчика, указанной в бронировании, или обратитесь в отель.",
    );

  const linkNumber = async (number: string, requestedUserId?: string) => {
    if (!enabled || !service.client)
      throw new HttpError(
        503,
        "TRAVELLINE_ACCOUNT_DISABLED",
        "Автоматическая привязка TravelLine пока не подключена.",
      );
    const owner = await service.client.getReservationOwner(number);
    const emails = travelLineOwnerEmails(owner);
    const identity = await resolveUser(emails);
    // Index contains only booking number and contact hashes, never a full unclaimed reservation.
    await save(`${indexPrefix}${emailHash(number)}`, {
      number,
      emailHashes: emails.map(emailHash),
    });
    if (!identity || (requestedUserId && identity.userId !== requestedUserId)) {
      if (requestedUserId) throw unavailable();
      return;
    }
    const rawBooking = await service.client.getBooking(number);
    const snapshot = travelLineBookingSnapshot(rawBooking);
    const result = await database.client
      .$transaction(async (tx) => {
        // Recheck identity in the transaction; never move a manually linked booking to another account.
        const current = await tx.guestUser.findUnique({
          where: { id: identity.userId },
          select: { email: true },
        });
        if (normalizeEmail(current?.email ?? "") !== identity.email)
          throw unavailable();
        const existing = await tx.guestBooking.findUnique({
          where: {
            provider_providerPropertyId_providerBookingId: {
              provider: "travelline",
              providerPropertyId: propertyId,
              providerBookingId: number,
            },
          },
        });
        if (existing && existing.userId !== identity.userId) {
          if (requestedUserId) throw unavailable();
          return null;
        }
        // Unique provider/property/number constraint also prevents concurrent duplicate imports.
        return existing
          ? existing
          : tx.guestBooking.create({
              data: { ...snapshot, userId: identity.userId },
            });
      })
      .catch(async (error) => {
        if (
          !error ||
          typeof error !== "object" ||
          !("code" in error) ||
          error.code !== "P2002"
        )
          throw error;
        const existing = await database.client.guestBooking.findUnique({
          where: {
            provider_providerPropertyId_providerBookingId: {
              provider: "travelline",
              providerPropertyId: propertyId,
              providerBookingId: number,
            },
          },
        });
        if (existing?.userId === identity.userId) return existing;
        if (requestedUserId) throw unavailable();
        return null;
      });
    if (result && owner?.pmsPersonId) {
      try {
        const cards = await service.client.getLoyaltyCards(owner.pmsPersonId);
        await save(
          `${cardsPrefix}${identity.userId}.${emailHash(owner.pmsPersonId)}`,
          {
            emailHash: emailHash(identity.email),
            source: "pms",
            syncedAt: new Date().toISOString(),
            cards,
          },
        );
      } catch {
        // A card applied to an owned reservation is evidence about that booking,
        // not a claim about the guest's current tier, balance or card validity.
        const cards = travelLineBookingCards(rawBooking);
        if (cards.length)
          await save(
            `${cardsPrefix}${identity.userId}.booking.${emailHash(number)}`,
            {
              emailHash: emailHash(identity.email),
              source: "booking",
              syncedAt: new Date().toISOString(),
              cards,
            },
          );
        logger.warn(
          { code: "TRAVELLINE_LOYALTY_REFRESH_FAILED" },
          "TravelLine loyalty refresh deferred",
        );
      }
    }
  };

  const discover = () => {
    if (!enabled || !service.client || Date.now() < nextDiscoveryAt)
      return Promise.resolve();
    if (discovering) return discovering;
    nextDiscoveryAt = Date.now() + 60_000;
    discovering = (async () => {
      const readPage = async (key: string, initialSince?: string) => {
        const saved = await database.client.appSetting.findUnique({
          where: { key },
        });
        const parsed = stateSchema.safeParse(saved?.value);
        const state = parsed.success
          ? parsed.data
          : { startedAt: new Date().toISOString(), since: initialSince };
        const page = await service.client!.listBookings({
          count: 5,
          ...(state.continueToken
            ? { continueToken: state.continueToken }
            : state.since
              ? { lastModification: state.since }
              : {}),
        });
        for (const summary of page.bookingSummaries) {
          try {
            await linkNumber(summary.number);
          } catch (error) {
            // A channel reservation can exist in Booking Engine before it exists in PMS.
            // It will be retried by the overlapping live scan or by explicit guest lookup.
            if (
              error instanceof HttpError &&
              error.code === "TRAVELLINE_HTTP_404"
            )
              continue;
            throw error;
          }
        }
        if (page.hasMoreData && !page.continueToken)
          throw new Error("TravelLine continuation token missing");
        if (page.continueToken && page.continueToken === state.continueToken)
          throw new Error("TravelLine continuation token repeated");
        await save(
          key,
          page.hasMoreData
            ? { ...state, continueToken: page.continueToken }
            : {
                startedAt: new Date().toISOString(),
                // Overlap protects against eventual consistency and inclusive/exclusive timestamp boundaries.
                since: new Date(
                  new Date(state.startedAt).getTime() - 5 * 60_000,
                ).toISOString(),
              },
        );
      };
      // New bookings do not wait behind the initial historical backfill.
      await readPage(
        `${stateKey}.live`,
        new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
      );
      await readPage(stateKey);
    })()
      .catch((error) => {
        nextDiscoveryAt = Date.now() + 5 * 60_000;
        logger.warn(
          {
            code:
              error instanceof HttpError
                ? error.code
                : "TRAVELLINE_ACCOUNT_DISCOVERY_FAILED",
          },
          "TravelLine account import deferred; cursor retained",
        );
      })
      .finally(() => {
        discovering = undefined;
      });
    return discovering;
  };
  const syncUserBookings = (userId: string): Promise<void> => {
    if (!enabled || (refreshed.get(userId) ?? 0) > Date.now())
      return Promise.resolve();
    const pending = syncing.get(userId);
    if (pending) return pending;
    const task = (async () => {
      const email = await verifiedEmail(userId);
      if (!email) return;
      const rows = await database.client.appSetting.findMany({
        where: {
          key: {
            startsWith: indexPrefix,
            ...(positions.get(userId) ? { gt: positions.get(userId) } : {}),
          },
          value: { path: ["emailHashes"], array_contains: [emailHash(email)] },
        },
        orderBy: { key: "asc" },
        take: 10,
      });
      for (const row of rows) {
        const item = indexSchema.safeParse(row.value);
        if (item.success) {
          try {
            await linkNumber(item.data.number, userId);
          } catch (error) {
            if (
              error instanceof HttpError &&
              error.code === "TRAVELLINE_OWNERSHIP_NOT_VERIFIED"
            )
              continue;
            throw error;
          }
        }
      }
      if (rows.length === 10) positions.set(userId, rows.at(-1)!.key);
      else positions.delete(userId);
      refreshed.set(
        userId,
        Date.now() + (rows.length === 10 ? 10_000 : 5 * 60_000),
      );
      // Keep process-local bookkeeping bounded; persistent index handles newly registered guests.
      if (refreshed.size > 2000)
        for (const [id, expires] of refreshed)
          if (expires < Date.now()) {
            refreshed.delete(id);
            positions.delete(id);
          }
    })().finally(() => {
      syncing.delete(userId);
    });
    syncing.set(userId, task);
    return task;
  };
  return {
    enabled,
    discover,
    syncUserBookings,
    checkConnection: async (): Promise<{
      enabled: boolean;
      pmsAvailable: boolean | null;
      loyaltyApiAvailable: boolean | null;
      indexedBookings?: number;
      linkedBookings?: number;
      profilesChecked?: number;
      profileFailures?: Array<{ code: string; details?: unknown }>;
      stage?: string;
      code?: string;
      details?: unknown;
    }> => {
      if (!enabled || !service.client)
        return {
          enabled: false,
          pmsAvailable: false,
          loyaltyApiAvailable: false,
        };
      const [indexedBookings, linkedBookings] = await Promise.all([
        database.client.appSetting.count({
          where: { key: { startsWith: indexPrefix } },
        }),
        database.client.guestBooking.count({
          where: { provider: "travelline", providerPropertyId: propertyId },
        }),
      ]);
      const audit = { indexedBookings, linkedBookings };
      let stage = "booking-list";
      let pmsAvailable: true | null = null;
      const checkedProfiles = new Set<string>();
      const profileFailures: Array<{ code: string; details?: unknown }> = [];
      try {
        const page = await service.client.listBookings({
          count: 5,
          lastModification: new Date(
            Date.now() - 2 * 24 * 60 * 60_000,
          ).toISOString(),
        });
        for (const summary of page.bookingSummaries) {
          try {
            stage = "reservation-owner";
            const owner = await service.client.getReservationOwner(
              summary.number,
            );
            pmsAvailable = true;
            if (owner?.pmsPersonId && !checkedProfiles.has(owner.pmsPersonId)) {
              checkedProfiles.add(owner.pmsPersonId);
              stage = "loyalty-cards";
              try {
                await service.client.getLoyaltyCards(owner.pmsPersonId);
                return {
                  enabled,
                  ...audit,
                  pmsAvailable,
                  loyaltyApiAvailable: true,
                  profilesChecked: checkedProfiles.size,
                  profileFailures,
                };
              } catch (error) {
                profileFailures.push({
                  code:
                    error instanceof HttpError
                      ? error.code
                      : "TRAVELLINE_PROFILE_UNAVAILABLE",
                  details:
                    error instanceof HttpError ? error.details : undefined,
                });
              }
            }
          } catch (error) {
            if (
              error instanceof HttpError &&
              error.code === "TRAVELLINE_HTTP_404"
            )
              continue;
            throw error;
          }
        }
        return {
          enabled,
          ...audit,
          pmsAvailable,
          loyaltyApiAvailable: null,
          profilesChecked: checkedProfiles.size,
          profileFailures,
        };
      } catch (error) {
        return {
          enabled,
          ...audit,
          pmsAvailable,
          loyaltyApiAvailable: null,
          stage,
          code:
            error instanceof HttpError ? error.code : "TRAVELLINE_CHECK_FAILED",
          details: error instanceof HttpError ? error.details : undefined,
        };
      }
    },
    linkBooking: async (userId: string, number: string) => {
      if (!(await verifiedEmail(userId))) throw unavailable();
      try {
        await linkNumber(number, userId);
      } catch (error) {
        if (
          error instanceof HttpError &&
          [
            "TRAVELLINE_HTTP_404",
            "TRAVELLINE_BOOKING_MISMATCH",
            "TRAVELLINE_PMS_RESPONSE_INVALID",
          ].includes(error.code)
        )
          throw unavailable();
        throw error;
      }
      return { linked: true };
    },
    status: async (userId: string) => {
      const email = await verifiedEmail(userId);
      const rows =
        enabled && email
          ? await database.client.appSetting.findMany({
              where: { key: { startsWith: `${cardsPrefix}${userId}.` } },
            })
          : [];
      const fresh = rows.flatMap((row) => {
        const parsed = cardCacheSchema.safeParse(row.value);
        return parsed.success &&
          parsed.data.emailHash === emailHash(email!) &&
          Date.now() - new Date(parsed.data.syncedAt).getTime() < 15 * 60_000
          ? [parsed.data]
          : [];
      });
      const cards = [
        ...new Map(
          fresh
            .flatMap((x) =>
              x.cards.map((card) => ({ ...card, source: x.source })),
            )
            .map((card) => [`${card.programId}:${card.cardNumber}`, card]),
        ).values(),
      ];
      return {
        enabled,
        nativeAccountUrl:
          service.enabled && /^\d+$/u.test(propertyId)
            ? `https://guest.travelline.ru/guest-account/${propertyId}/auth`
            : null,
        emailVerified: Boolean(email),
        loyalty: {
          status: fresh.length ? "available" : "unavailable",
          cards,
          syncedAt:
            fresh
              .map((x) => x.syncedAt)
              .sort()
              .at(-1) ?? null,
        },
      };
    },
  };
};

export type TravelLineAccountService = ReturnType<
  typeof createTravelLineAccountService
>;
