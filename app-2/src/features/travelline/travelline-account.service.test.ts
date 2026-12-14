import assert from "node:assert/strict";
import test from "node:test";
import type { Logger } from "pino";

import type { Database } from "../../lib/database/database.js";
import {
  createTravelLineAccountService,
  travelLineOwnerEmails,
} from "./travelline-account.service.js";
import type { TravelLineService } from "./travelline.service.js";

const number = "20261214-21062-1";
const raw = {
  propertyId: "21062",
  number,
  modifiedDateTime: "2026-12-14T00:00:00Z",
  status: "Active",
  currencyCode: "RUB",
  guaranteeInfo: { totalPrepaid: 12000 },
  total: { priceAfterTax: 12000 },
  roomStays: [
    {
      stayDates: {
        arrivalDateTime: "2026-12-20T14:00",
        departureDateTime: "2026-12-22T12:00",
      },
      roomType: { name: "Стандарт" },
      guestCount: { adultCount: 2 },
    },
  ],
};
const harness = () => {
  const settings = new Map<string, { key: string; value: unknown }>();
  let users = [{ id: "guest-1", email: "guest@example.com" }];
  let verified = true;
  let booking: Record<string, unknown> | null = null;
  let ownerEmail = " GUEST@example.com ";
  let reads = 0;
  let failOwner = false;
  let failCards = false;
  let mixedProfiles = false;
  let enabled = true;
  const calls: unknown[] = [];
  const tx = {
    guestUser: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        users.find((u) => u.id === where.id) ?? null,
      findMany: async () => users,
    },
    guestEmailVerification: {
      findFirst: async () => (verified ? { id: "otp-1" } : null),
    },
    guestBooking: {
      count: async () => (booking ? 1 : 0),
      findUnique: async () => booking,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        booking = { id: "booking-1", ...data };
        return booking;
      },
    },
    appSetting: {
      count: async () =>
        [...settings.keys()].filter((key) => key.includes(".index.")).length,
      findUnique: async ({ where }: { where: { key: string } }) =>
        settings.get(where.key) ?? null,
      findMany: async ({
        where,
      }: {
        where: { key: { startsWith: string }; value?: unknown };
      }) =>
        [...settings.values()].filter((x) =>
          x.key.startsWith(where.key.startsWith),
        ),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { key: string };
        create: { key: string; value: unknown };
        update: { value: unknown };
      }) => {
        settings.set(
          where.key,
          settings.has(where.key)
            ? { key: where.key, value: update.value }
            : create,
        );
      },
    },
  };
  const database = {
    client: {
      ...tx,
      $transaction: async (fn: (value: typeof tx) => Promise<unknown>) =>
        fn(tx),
    },
  } as unknown as Database;
  const service = {
    enabled: true,
    configuration: {
      propertyId: "21062",
      get pmsEnabled() {
        return enabled;
      },
    },
    client: {
      listBookings: async (input: unknown) => {
        calls.push(input);
        return {
          bookingSummaries: mixedProfiles
            ? [{ number }, { number: "second" }]
            : [{ number }],
          hasMoreData: false,
        };
      },
      getReservationOwner: async (requestedNumber: string) => {
        if (failOwner) throw new Error("provider failed");
        return {
          pmsPersonId: requestedNumber === "second" ? "person-2" : "person-1",
          emails: [{ address: ownerEmail }],
        };
      },
      getBooking: async () => {
        reads++;
        return {
          ...raw,
          guaranteeInfo: {
            ...raw.guaranteeInfo,
            loyalty: {
              cards: [
                {
                  loyaltySystemId: "TLStatusLevel",
                  cardNumber: "booking-card",
                },
              ],
            },
          },
        };
      },
      getLoyaltyCards: async (personId: string) => {
        if (failCards || (mixedProfiles && personId === "person-1"))
          throw new Error("cards unavailable");
        return [{ programId: "loyalty-1", cardNumber: "123456" }];
      },
    },
  } as unknown as TravelLineService;
  const create = () =>
    createTravelLineAccountService(database, service, {
      warn: () => {},
    } as unknown as Logger);
  return {
    create,
    settings,
    calls,
    booking: () => booking,
    reads: () => reads,
    setVerified: (value: boolean) => {
      verified = value;
    },
    setUsers: (value: typeof users) => {
      users = value;
    },
    setOwner: (value: string) => {
      ownerEmail = value;
    },
    setBooking: (value: Record<string, unknown>) => {
      booking = value;
    },
    mixedProfiles: () => {
      mixedProfiles = true;
    },
    failCards: () => {
      failCards = true;
    },
    fail: () => {
      failOwner = true;
    },
    disable: () => {
      enabled = false;
    },
  };
};

test("matches only normalized valid booker emails", () => {
  assert.deepEqual(
    travelLineOwnerEmails({
      emails: [
        { address: " GUEST@example.com " },
        { address: "guest@example.com" },
        { address: "broken" },
      ],
    }),
    ["guest@example.com"],
  );
  assert.deepEqual(travelLineOwnerEmails(null), []);
});

test("verified booker imports automatically and receives actual cards, never a made-up balance", async () => {
  const h = harness();
  const account = h.create();
  await account.discover();
  assert.equal(h.booking()?.userId, "guest-1");
  assert.equal(h.booking()?.providerBookingId, number);
  assert.equal(h.booking()?.paymentStatus, "succeeded");
  const status = await account.status("guest-1");
  assert.equal(status.loyalty.status, "available");
  assert.deepEqual(status.loyalty.cards, [
    { programId: "loyalty-1", cardNumber: "123456", source: "pms" },
  ]);
  assert.equal("balance" in status.loyalty, false);
  assert.equal(
    h.calls.length,
    2,
    "recent arrivals are scanned independently of history",
  );
});

test("unverified email cannot expose a reservation or loyalty card", async () => {
  const h = harness();
  h.setVerified(false);
  const account = h.create();
  await account.discover();
  assert.equal(h.booking(), null);
  assert.equal(h.reads(), 0);
  await assert.rejects(account.linkBooking("guest-1", number), {
    code: "TRAVELLINE_OWNERSHIP_NOT_VERIFIED",
  });
  assert.deepEqual((await account.status("guest-1")).loyalty.cards, []);
});

test("wrong email, ambiguous accounts and another guest's booking cannot be claimed", async () => {
  for (const kind of ["wrong-email", "duplicate-email", "already-linked"]) {
    const h = harness();
    if (kind === "wrong-email") h.setOwner("other@example.com");
    if (kind === "duplicate-email")
      h.setUsers([
        { id: "guest-1", email: "guest@example.com" },
        { id: "guest-2", email: "GUEST@example.com" },
      ]);
    if (kind === "already-linked")
      h.setBooking({ id: "existing", userId: "guest-2" });
    await assert.rejects(h.create().linkBooking("guest-1", number), {
      code: "TRAVELLINE_OWNERSHIP_NOT_VERIFIED",
    });
    assert.ok(!h.booking() || h.booking()?.userId === "guest-2");
  }
});

test("guest registered after import receives indexed history after email verification", async () => {
  const h = harness();
  h.setVerified(false);
  await h.create().discover();
  assert.equal(h.booking(), null);
  assert.ok([...h.settings.values()].some((x) => x.key.includes(".index.")));
  h.setVerified(true);
  await h.create().syncUserBookings("guest-1");
  assert.equal(h.booking()?.userId, "guest-1");
});

test("provider failures retain cursor and do not mark data imported", async () => {
  const h = harness();
  h.fail();
  await h.create().discover();
  assert.equal(h.booking(), null);
  assert.equal(
    [...h.settings.keys()].some((x) => x.includes(".cursor.")),
    false,
  );
});

test("PMS opt-in defaults off and no provider data is read", async () => {
  const h = harness();
  h.disable();
  const account = h.create();
  await account.discover();
  await account.syncUserBookings("guest-1");
  assert.equal(account.enabled, false);
  assert.equal(h.calls.length, 0);
  assert.equal(h.reads(), 0);
});

test("loyalty profile failure does not block bookings and labels a card from an owned reservation", async () => {
  const h = harness();
  h.failCards();
  const account = h.create();
  await account.discover();
  assert.equal(h.booking()?.userId, "guest-1");
  const status = await account.status("guest-1");
  assert.deepEqual(status.loyalty.cards, [
    {
      programId: "TLStatusLevel",
      cardNumber: "booking-card",
      source: "booking",
    },
  ]);
});

test("connection check continues past a broken loyalty profile instead of reporting the whole API down", async () => {
  const h = harness();
  h.mixedProfiles();
  const result = await h.create().checkConnection();
  assert.equal(result.pmsAvailable, true);
  assert.equal(result.loyaltyApiAvailable, true);
  assert.equal(result.profilesChecked, 2);
  assert.equal(result.profileFailures?.length, 1);
  assert.equal(result.linkedBookings, 0);
});

test("failed sample profiles do not establish that the loyalty API is globally unavailable", async () => {
  const h = harness();
  h.failCards();
  const result = await h.create().checkConnection();
  assert.equal(result.pmsAvailable, true);
  assert.equal(result.loyaltyApiAvailable, null);
  assert.equal(result.profileFailures?.length, 1);
  assert.equal(
    (await h.create().status("guest-1")).nativeAccountUrl,
    "https://guest.travelline.ru/guest-account/21062/auth",
  );
});
