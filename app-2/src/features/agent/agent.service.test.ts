import assert from "node:assert/strict";
import test from "node:test";

import type { Database } from "../../lib/database/database.js";
import { createTravelLineService } from "../travelline/travelline.service.js";
import {
  formatEpteraOffersForGuest,
  normalizeAgentOfferSummaries,
  selectPrimaryEpteraOffers,
} from "./agent-booking.js";
import { createAiAgentService } from "./agent.service.js";

const offer = {
  benefits: ["Завтрак"],
  boardType: "Завтрак",
  currency: "RUB",
  discountedPrice: 9_000,
  id: "offer-1",
  rateDescription: "Гибкий тариф",
  rateType: "Гибкий",
  roomArea: 28,
  roomCapacity: 2,
  roomDescription: "Номер с видом на лес",
  roomImageUrl: null,
  roomToSell: 3,
  roomType: "Стандарт",
  price: 10_000,
};

const createHarness = (
  options: {
    travelLine?: boolean;
    emptyOffersFirst?: boolean;
    emptyOffers?: boolean;
    requestedAdults?: number;
    epteraEnabled?: boolean;
    gatewayFailure?: boolean;
    initialDetails?: Record<string, unknown>;
    initialAgentMessage?: string;
    initialContact?: string;
    initialRequester?: string;
    malformedConfirmation?: boolean;
    requestedRoomCount?: number;
  } = {},
) => {
  let details: Record<string, unknown> = options.initialDetails ?? {};
  let emptyOffersRemaining = options.emptyOffersFirst ? 1 : 0;
  const published: Array<{
    author: string;
    text: string;
    bookingUrl?: string;
  }> = [];
  const conversationMessages: Array<{
    author: string;
    conversationId: string;
    text: string;
  }> = options.initialAgentMessage
    ? [
        {
          author: "agent",
          conversationId: "conversation-eptera-disabled",
          text: options.initialAgentMessage,
        },
      ]
    : [];
  const bookingSearches: unknown[] = [];
  const requestBodies: Array<{
    messages?: Array<{ content?: string; role?: string }>;
    model?: string;
    temperature?: number;
  }> = [];
  const knowledgeQueries: string[] = [];
  const models: string[] = [];
  const reservations: unknown[] = [];
  const prompts: string[] = [];
  const warnings: Array<{
    fields: Record<string, unknown>;
    message: string;
  }> = [];
  const settings = {
    bookingUrl: "/booking",
    canCheckAvailability: true,
    canCreateBooking: true,
    canCreateRequest: true,
    canTransferToEmployee: true,
    enabled: true,
    max: true,
    site: true,
    tone: "спокойный",
    language: "русский",
    vk: true,
    voice: true,
  };
  const client = {
    adminRequest: {
      findUnique: async () => ({
        contact: options.initialContact ?? null,
        details,
        requester: options.initialRequester ?? null,
      }),
      update: async ({ data }: { data: { details: unknown } }) => {
        details = data.details as Record<string, unknown>;
        return { details };
      },
    },
    agentRule: { findMany: async () => [] },
    agentScenario: {
      create: async () => ({}),
      findFirst: async () => null,
      findMany: async () => [],
    },
    agentTransferRule: {
      create: async () => ({}),
      findFirst: async () => null,
      findMany: async () => [],
    },
    appSetting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        where.key === "agent.settings" ? { value: settings } : null,
    },
    knowledgeChunk: { findMany: async () => [] },
    knowledgeQueryLog: {
      create: async ({ data }: { data: { query: string } }) => {
        knowledgeQueries.push(data.query);
        return {};
      },
    },
    siteContent: {
      findFirst: async () => null,
      findMany: async () => [],
    },
  };
  const chat = {
    list: async (conversationId: string) =>
      conversationMessages.filter(
        (item) => item.conversationId === conversationId,
      ),
    publish: async (
      conversationId: string,
      author: string,
      text: string,
      bookingUrl?: string,
    ) => {
      published.push({ author, bookingUrl, text });
      conversationMessages.push({ author, conversationId, text });
      return { text };
    },
    publishStatus: () => undefined,
  };
  const booking = {
    offers: async (input: unknown) => {
      bookingSearches.push(input);
      if (options.emptyOffers) return { offers: [], search: input };
      if (emptyOffersRemaining > 0) {
        emptyOffersRemaining -= 1;
        return { offers: [], search: input };
      }
      return { offers: [offer], search: input };
    },
    createReservation: async (input: unknown) => {
      reservations.push(input);
      return {
        payment: { confirmationUrl: "https://yookassa.test/payment-1" },
      };
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as {
      model?: string;
      temperature?: number;
      messages?: Array<{ content?: string; role?: string }>;
    };
    requestBodies.push(body);
    if (body.model) models.push(body.model);
    const systemPrompt =
      body.messages?.find((item) => item.role === "system")?.content ?? "";
    const userPrompt =
      body.messages?.find((item) => item.role === "user")?.content ?? "";
    const prompt = `${systemPrompt}\n\n${userPrompt}`;
    prompts.push(prompt);
    if (options.gatewayFailure)
      return new Response(
        JSON.stringify({
          error: {
            code: "unsupported_value",
            message: "Invalid authorization value Bearer test-key",
            type: "invalid_request_error",
          },
        }),
        { headers: { "x-request-id": "req-test" }, status: 400 },
      );
    const guestMessage =
      userPrompt.match(/Сообщение гостя:\s*(.*)$/u)?.[1] ?? "";
    const outcomeText = userPrompt.match(
      /Проверенный результат действия: (.*)$/mu,
    )?.[1];
    const actionOutcome = outcomeText
      ? (JSON.parse(outcomeText) as {
          optionsFound?: number;
          missingContactFields?: string[];
          status?: string;
          tool?: string;
        })
      : null;
    const content = actionOutcome
      ? {
          action: "answer",
          answer:
            actionOutcome.status === "created"
              ? "Бронь создана, ссылка на оплату приложена. На оплату есть 30 минут."
              : actionOutcome.status === "registered"
                ? "Ваше обращение зарегистрировано. Сотрудник свяжется с вами."
                : actionOutcome.status === "handoff_requested"
                  ? "Сейчас подключу к разговору сотрудника."
                  : actionOutcome.status === "completed"
                    ? actionOutcome.optionsFound
                      ? "На выбранные даты доступен номер **Стандарт**. Цена за ночь: 4 500 ₽."
                      : "На эти даты не нашлось подтверждённых вариантов."
                    : actionOutcome.status === "not_created" &&
                        actionOutcome.missingContactFields?.includes("email")
                      ? "Чтобы отправить чек ЮKassa и связать бронь с личным кабинетом, пожалуйста, сообщите ваш email."
                      : "Не удалось выполнить действие; сейчас уточню, как продолжить.",
        }
      : /Да, бронируйте|создавай|подтверждаю/iu.test(guestMessage)
        ? {
            action: "create_booking",
            answer: "Оформляю выбранный вариант.",
            booking: options.malformedConfirmation
              ? {
                  adults: "один",
                  checkInDate: "13 августа 2026",
                  checkOutDate: "15 августа 2026",
                  email: "не email",
                  firstName: "Стандарт",
                  lastName: "",
                  offerId: "Стандарт",
                  phone: "не телефон",
                  roomCount: 0,
                }
              : {
                  adults: 1,
                  checkInDate: "2026-10-13",
                  checkOutDate: "2026-10-15",
                  childAges: [],
                  email: "ivan@example.com",
                  firstName: "Иван",
                  lastName: "Иванов",
                  offerId: "offer-1",
                  phone: "+79990000000",
                  roomCount: 1,
                },
            confirmed: true,
            offerId: "offer-1",
          }
        : /обратный звонок/iu.test(guestMessage)
          ? {
              action: "create_request",
              answer: "Сейчас зафиксирую ваше обращение.",
              name: "Иван Иванов",
              phone: "+79990000000",
            }
          : /Нужен номер/iu.test(guestMessage)
            ? {
                action: "check_availability",
                answer: "Сейчас проверяю доступность.",
                booking: {
                  adults: options.requestedAdults ?? 1,
                  checkInDate: "2026-10-13",
                  checkOutDate: "2026-10-15",
                  childAges: [],
                  roomCount: options.requestedRoomCount ?? 1,
                },
              }
            : /^(?:привет|здравствуйте|добрый день)[,!\s]/iu.test(guestMessage)
              ? {
                  action: "answer",
                  answer: "Привет! Спасибо, всё хорошо 🙂 Чем могу помочь?",
                }
              : /расскажите.*spa/iu.test(guestMessage)
                ? {
                    action: "open_page",
                    answer: "В SPA есть бассейн, сауны и массажные процедуры.",
                    page: "spa",
                  }
                : /расскажите.*номера/iu.test(guestMessage)
                  ? {
                      action: "open_page",
                      answer: "В отеле есть несколько категорий номеров.",
                      page: "rooms",
                    }
                  : guestMessage.includes("Беру вариант 1")
                    ? {
                        action: "answer",
                        answer: "Хорошо, для оформления нужны контакты.",
                        offerId: "offer-1",
                      }
                    : /(?:телефон|89525012159)/iu.test(guestMessage)
                      ? {
                          action: "answer",
                          answer:
                            "Спасибо, Дима. Для бронирования осталось сообщить email.",
                          offerId: "offer-1",
                        }
                      : /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(guestMessage)
                        ? {
                            action: "answer",
                            answer:
                              "Благодарю, данные получили. Подтвердите, пожалуйста, создание брони.",
                            offerId: "offer-1",
                          }
                        : /погода на Марсе/iu.test(guestMessage)
                          ? {
                              action: "answer",
                              answer:
                                "Не могу подсказать погоду на Марсе, но могу помочь с отдыхом в АЛСМА или подобрать даты поездки.",
                            }
                          : /заезд и выезд/iu.test(guestMessage)
                            ? {
                                action: "answer",
                                answer:
                                  "Не нашёл подтверждённого времени заезда и выезда в доступных материалах.",
                              }
                            : {
                                action: "answer",
                                answer:
                                  "Сейчас подтверждённых вариантов по этим датам нет.",
                              };
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(content) } }],
      }),
      text: async () => "",
    } as Response;
  };
  const service = createAiAgentService({
    apiKey: "test-key",
    baseUrl: "https://gateway.test/v1",
    booking: booking as never,
    bookingReturnUrl: "https://alsma.ru/booking/return",
    travelLineSiteBookingUrl: "https://alsma.ru/booking",
    bookingUrl: "/booking",
    chat: chat as never,
    database: { client } as unknown as Database,
    epteraEnabled: options.epteraEnabled,
    travelLine: options.travelLine
      ? createTravelLineService({
          enabled: true,
          clientId: "test",
          clientSecret: "test",
          propertyId: "21062",
          bookingUrl: "https://booking.example/reserve",
        })
      : undefined,
    logger: {
      warn: (fields: Record<string, unknown>, message: string) =>
        warnings.push({ fields, message }),
    } as never,
  });
  const testService = {
    ...service,
    reply: async (
      conversationId: string,
      message: string,
      channel?: "site" | "vk" | "max",
      isCurrent?: () => Promise<boolean>,
    ) => {
      conversationMessages.push({
        author: "guest",
        conversationId,
        text: message,
      });
      return service.reply(conversationId, message, channel, isCurrent);
    },
  };
  return {
    bookingSearches,
    details: () => details,
    knowledgeQueries,
    models,
    originalFetch,
    prompts,
    published,
    requestBodies,
    reservations,
    service: testService,
    warnings,
  };
};

test("lets the model choose Eptera availability and use its verified result", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-1",
      "Нужен номер с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    assert.match(harness.published.at(-1)?.text ?? "", /Стандарт/u);
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /Цена за ночь: 4[\s\u00a0]?500 ₽/u,
    );
    assert.match(harness.published.at(-1)?.text ?? "", /\*\*Стандарт\*\*/u);
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /Завтрак|тариф|питание/u,
    );
    assert.doesNotMatch(harness.published.at(-1)?.text ?? "", /offerId=/u);
    await harness.service.reply("conversation-1", "Сравните варианты по цене");
    assert.equal(harness.bookingSearches.length, 1);
    assert.deepEqual(harness.bookingSearches[0], {
      adults: 1,
      checkIn: "2026-10-13",
      checkOut: "2026-10-15",
      childAges: [],
      children: 0,
      currency: "RUB",
      language: "ru",
      nationality: "RU",
      roomCount: 1,
    });
    assert.match(harness.prompts[1] ?? "", /offerId: offer-1/u);
    assert.match(
      harness.prompts[0] ?? "",
      /Веди себя как хороший мальчик, по всем деталям Алсмы отвечай только проверенной информацией из документации и тулов Алсмы\./u,
    );
    assert.match(harness.prompts[0] ?? "", /AI-агент-помощник отеля «Алсма»/u);
    assert.match(
      harness.prompts[0] ?? "",
      /обходительным и дружелюбным, обращайся к гостям на «Вы»/u,
    );
    assert.match(
      harness.prompts[0] ?? "",
      /сам выбери соответствующую ссылку.*сначала дай содержательный ответ/su,
    );
    assert.match(
      harness.prompts[0] ?? "",
      /Перед созданием брони обязательно получи явное подтверждение гостя/u,
    );
    assert.doesNotMatch(harness.prompts[0] ?? "", /не упоминай, что ты AI/u);
    assert.equal(harness.models[0], "gpt-6-luna");
    assert.equal(harness.requestBodies[0]?.temperature, undefined);
    assert.equal(harness.requestBodies[0]?.messages?.[0]?.role, "system");
    assert.doesNotMatch(harness.prompts[0] ?? "", /ровно два варианта/u);
    assert.doesNotMatch(
      harness.prompts[0] ?? "",
      /Выбранный сценарий для этого сообщения/u,
    );
    assert.equal(harness.details().availabilityOffers instanceof Array, true);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("does not pass saved Eptera offers or prior agent quotes to the model while disabled", async () => {
  const harness = createHarness({
    epteraEnabled: false,
    initialAgentMessage: "Раньше предлагал тариф за 987654 ₽.",
    initialDetails: {
      availabilityOffers: [
        {
          ...offer,
          discountedPrice: 987_654,
          id: "cached-eptera-offer",
          price: 987_654,
          roomType: "Эптера-старый номер",
        },
      ],
      bookingContext: {
        adults: 1,
        checkInDate: "2026-10-13",
        checkOutDate: "2026-10-15",
        offerId: "cached-eptera-offer",
        roomCount: 1,
      },
      bookingPreparation: "awaiting_confirmation",
    },
  });
  try {
    await harness.service.reply(
      "conversation-eptera-disabled",
      "Нужен номер с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    assert.equal(harness.bookingSearches.length, 0);
    assert.doesNotMatch(
      harness.prompts[0] ?? "",
      /987654|cached-eptera-offer|Эптера-старый номер/u,
    );
    assert.deepEqual(harness.details().availabilityOffers, []);
    assert.equal(
      (harness.details().bookingContext as { offerId?: string }).offerId,
      undefined,
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("adds a matching page link without replacing the assistant answer", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-page-links",
      "Расскажите про SPA",
    );
    assert.equal(
      harness.published.at(-1)?.text,
      "В SPA есть бассейн, сауны и массажные процедуры.",
    );
    assert.equal(harness.published.at(-1)?.bookingUrl, "/spa");

    await harness.service.reply(
      "conversation-page-links",
      "Расскажите про номера",
    );
    assert.equal(
      harness.published.at(-1)?.text,
      "В отеле есть несколько категорий номеров.",
    );
    assert.equal(harness.published.at(-1)?.bookingUrl, "/rooms");
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("lets the model choose a request tool and write the result response", async () => {
  const harness = createHarness({
    initialDetails: { channelType: "chat", source: "Сайт" },
  });
  try {
    await harness.service.reply(
      "conversation-agent-request",
      "Пожалуйста, закажите обратный звонок, мой телефон +79990000000",
    );
    assert.equal(harness.prompts.length, 2);
    assert.equal(harness.details().agentRequestCreated, true);
    assert.equal(harness.details().source, "Сайт");
    assert.match(
      harness.prompts[1] ?? "",
      /Проверенный результат действия: \{"tool":"create_request","status":"registered"\}/u,
    );
    assert.equal(
      harness.published.at(-1)?.text,
      "Ваше обращение зарегистрировано. Сотрудник свяжется с вами.",
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("attaches a matching detail page while keeping the answer", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-detail-link",
      "Расскажите подробнее про SPA",
    );
    assert.equal(
      harness.published.at(-1)?.text,
      "В SPA есть бассейн, сауны и массажные процедуры.",
    );
    assert.equal(harness.published.at(-1)?.bookingUrl, "/spa");
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("logs Gateway failures without retaining raw secrets", async () => {
  const harness = createHarness({ gatewayFailure: true });
  try {
    await harness.service.reply("gateway-failure", "Привет, как дела?");
    assert.equal(harness.warnings.length, 2);
    const fields = harness.warnings[0]?.fields;
    assert.equal(fields?.gatewayStatus, 400);
    assert.equal(fields?.gatewayErrorCode, "unsupported_value");
    assert.equal(fields?.gatewayErrorType, "invalid_request_error");
    assert.equal(fields?.gatewayRequestId, "req-test");
    assert.doesNotMatch(String(fields?.gatewayErrorMessage), /test-key/u);
    assert.equal(Object.hasOwn(fields ?? {}, "gatewayError"), false);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("retries an empty availability response and lets the model describe the result", async () => {
  const harness = createHarness({ emptyOffersFirst: true });
  try {
    await harness.service.reply(
      "conversation-delayed-availability",
      "Нужен номер с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    assert.equal(harness.bookingSearches.length, 2);
    assert.equal(harness.prompts.length, 2);
    assert.match(harness.published.at(-1)?.text ?? "", /Стандарт/u);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("hands a group availability request to a manager when no options are confirmed", async () => {
  const harness = createHarness({
    emptyOffers: true,
    requestedAdults: 6,
    travelLine: true,
  });
  try {
    const result = await harness.service.reply(
      "conversation-group-availability",
      "Нужен номер для 6 взрослых с 2026-10-13 по 2026-10-15",
    );
    assert.equal(harness.bookingSearches.length, 2);
    assert.equal(result?.action, "transfer");
    assert.equal(harness.details().agentRequestCreated, true);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("formats one compact block per room type without booking details", () => {
  const formatted = formatEpteraOffersForGuest(
    [
      offer,
      { ...offer, discountedPrice: 11_000, id: "offer-2" },
      { ...offer, roomType: "Супериор", roomArea: null, roomCapacity: 3 },
    ],
    "2026-10-13",
    "2026-10-15",
  );
  assert.equal((formatted.match(/\*\*/gu) ?? []).length, 4);
  assert.match(formatted, /\*\*Стандарт\*\*/u);
  assert.match(formatted, /\*\*Супериор\*\*/u);
  assert.match(formatted, /Вместимость: до 2 гостей/u);
  assert.match(formatted, /Площадь: 28 м²/u);
  assert.match(formatted, /Площадь: не указана/u);
  assert.match(formatted, /Цена за ночь: 4[\s\u00a0]?500 ₽/u);
  assert.doesNotMatch(formatted, /Завтрак|тариф|питание|offerId|включено/u);
});

test("normalizes the 117-offer Eptera payload before it reaches the chat", () => {
  const roomTypes = [
    "Стандарт трехместный",
    "Супериор",
    "Супериор трехместный",
    "Полулюкс",
    "Полулюкс +",
    "Полулюкс без балкона",
    "Двухуровневый полулюкс",
    "Двухуровневый полулюкс с 2 спальнями",
    "Люкс",
    'Коттедж "русская баня"',
  ];
  const payload = Array.from({ length: 117 }, (_, index) => ({
    ...offer,
    id: `payload-${index}`,
    roomType:
      index < 90
        ? roomTypes[index % roomTypes.length]!
        : index < 99
          ? "Гостевой Дом (ДЛЯ ГРУПП)№7"
          : index < 108
            ? "Корпус 2"
            : "Тест",
    roomDescription:
      index >= 90
        ? "объект для групповых заездов или тестовый номер"
        : offer.roomDescription,
    discountedPrice: 9_000 + index,
  }));
  const normalized = normalizeAgentOfferSummaries(payload);
  const primary = selectPrimaryEpteraOffers(normalized);
  const formatted = formatEpteraOffersForGuest(
    normalized,
    "2026-09-19",
    "2026-09-20",
  );

  assert.equal(payload.length, 117);
  assert.equal(normalized.length, 90);
  assert.equal(primary.length, roomTypes.length);
  assert.equal((formatted.match(/\*\*/gu) ?? []).length, roomTypes.length * 2);
  assert.doesNotMatch(
    formatted,
    /Гостевой Дом|Корпус 2|Тест|тариф|питание|offerId/u,
  );
  assert.doesNotMatch(formatted, /Комфортный номер|группов|техническ/u);
});

test("does not expose technical test tariffs to the booking agent", () => {
  assert.deepEqual(
    normalizeAgentOfferSummaries([
      { ...offer, id: "test-rate", rateType: "тест тест" },
      offer,
    ]),
    [offer],
  );
});

test("collects all missing contacts together and books the selected board after confirmation", async () => {
  const fullBoardOffer = {
    ...offer,
    boardType: "FB",
    discountedPrice: 21_679,
    id: "standard-fb",
    price: 21_679,
    rateType: "Выгодное бронирование",
    roomType: "Стандарт",
  };
  const allInclusiveOffer = {
    ...fullBoardOffer,
    boardType: "Все включено",
    id: "standard-all-inclusive",
  };
  const harness = createHarness({
    initialContact: "89525012159",
    initialDetails: {
      availabilityOffers: [fullBoardOffer, allInclusiveOffer],
      bookingContext: {
        adults: 2,
        checkInDate: "2026-10-20",
        checkOutDate: "2026-10-22",
        childAges: [],
        offerId: fullBoardOffer.id,
        roomCount: 1,
      },
    },
  });
  try {
    await harness.service.reply(
      "conversation-complete-contact",
      "Давайте всё включено",
    );
    assert.equal(harness.reservations.length, 0);
    assert.match(harness.published.at(-1)?.text ?? "", /имя и фамилию, email/u);
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /номер телефона/u,
    );
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /ссылка на оплату/u,
    );

    await harness.service.reply(
      "conversation-complete-contact",
      "d.naymow13@gmail.com",
    );
    assert.equal(harness.reservations.length, 0);
    assert.match(harness.published.at(-1)?.text ?? "", /имя и фамилию/u);

    await harness.service.reply(
      "conversation-complete-contact",
      "Дмитрий Наумов",
    );
    assert.equal(harness.reservations.length, 0);
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /питание «Все включено»/u,
    );
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /Подтверждаете создание брони/u,
    );

    await harness.service.reply("conversation-complete-contact", "подтверждаю");
    assert.equal(harness.reservations.length, 1);
    const reservation = harness.reservations[0] as {
      contact: {
        email: string;
        firstName: string;
        lastName: string;
        phone: string;
      };
      offerId: string;
    };
    assert.equal(reservation.contact.email, "d.naymow13@gmail.com");
    assert.equal(reservation.contact.phone, "89525012159");
    assert.equal(reservation.contact.firstName, "Дмитрий");
    assert.equal(reservation.contact.lastName, "Наумов");
    assert.equal(reservation.offerId, "standard-all-inclusive");
    assert.equal(
      (harness.published.at(-1) as { bookingUrl?: string }).bookingUrl,
      "https://yookassa.test/payment-1",
    );
    assert.match(harness.published.at(-1)?.text ?? "", /30 минут/u);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("does not accept contact details invented by the model", async () => {
  const harness = createHarness({
    initialDetails: {
      availabilityOffers: [offer],
      bookingContext: {
        adults: 1,
        checkInDate: "2026-10-13",
        checkOutDate: "2026-10-15",
        childAges: [],
        offerId: offer.id,
        roomCount: 1,
      },
    },
  });
  try {
    await harness.service.reply(
      "conversation-unverified-contacts",
      "Подтверждаю",
    );

    assert.equal(harness.reservations.length, 0);
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /имя и фамилию, номер телефона, email/u,
    );
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /ссылка на оплату/u,
    );
    const savedContact = harness.details().bookingContact as
      Record<string, unknown> | undefined;
    assert.deepEqual(savedContact, {});
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("keeps booking contacts, asks for confirmation, and accepts natural confirmation", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-contacts",
      "Нужен номер с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    await harness.service.reply("conversation-contacts", "Беру вариант 1");
    assert.equal(harness.details().bookingPreparation, "collecting_contacts");
    const knowledgeQueriesBeforeContacts = harness.knowledgeQueries.length;
    const contactMessage = "Дима Наумов, телефон 89525012159";
    await harness.service.reply("conversation-contacts", contactMessage);
    assert.equal(
      harness.knowledgeQueries.length,
      knowledgeQueriesBeforeContacts,
    );
    assert.match(harness.published.at(-1)?.text ?? "", /email/u);
    assert.doesNotMatch(harness.published.at(-1)?.text ?? "", /имя|фамилию/u);

    await harness.service.reply(
      "conversation-contacts",
      "email d.naymow13@gmail.com",
    );
    assert.equal(
      harness.knowledgeQueries.length,
      knowledgeQueriesBeforeContacts,
    );
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /Подтверждаете создание брони/u,
    );
    assert.doesNotMatch(harness.published.at(-1)?.text ?? "", /укажите имя/u);

    await harness.service.reply("conversation-contacts", "создавай");
    assert.equal(harness.reservations.length, 1);
    assert.equal(
      (harness.published.at(-1) as { bookingUrl?: string }).bookingUrl,
      "https://yookassa.test/payment-1",
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("extracts names from natural and labeled messages in the booking flow", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-screenshot-flow",
      "Нужен номер с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    await harness.service.reply(
      "conversation-screenshot-flow",
      "Беру вариант 1",
    );
    await harness.service.reply(
      "conversation-screenshot-flow",
      "Дима Наумов, телефон 89525012159",
    );
    assert.match(harness.published.at(-1)?.text ?? "", /email/u);
    assert.doesNotMatch(harness.published.at(-1)?.text ?? "", /имя|фамилию/u);

    await harness.service.reply(
      "conversation-screenshot-flow",
      "Имя: Дима / Фамилия: Наумов / email: d.naymow13@gmail.com",
    );
    const knowledgeQueriesBeforeConfirmation = harness.knowledgeQueries.length;
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /Подтверждаете создание брони/u,
    );
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /Точной информации|ещё нужны/u,
    );
    await harness.service.reply("conversation-screenshot-flow", "подтверждаю");
    assert.equal(
      harness.knowledgeQueries.length,
      knowledgeQueriesBeforeConfirmation,
    );
    assert.equal(harness.reservations.length, 1);
    const reservation = harness.reservations[0] as {
      contact?: {
        email?: string;
        firstName?: string;
        lastName?: string;
        phone?: string;
      };
    };
    assert.deepEqual(reservation.contact, {
      email: "d.naymow13@gmail.com",
      firstName: "Дима",
      lastName: "Наумов",
      phone: "89525012159",
    });
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("creates a booking from saved state when the model repeats malformed booking JSON", async () => {
  const harness = createHarness({ malformedConfirmation: true });
  try {
    await harness.service.reply(
      "conversation-malformed-confirmation",
      "Нужен номер с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    await harness.service.reply(
      "conversation-malformed-confirmation",
      "Беру вариант 1",
    );
    await harness.service.reply(
      "conversation-malformed-confirmation",
      "Дима Наумов, телефон 89525012159",
    );
    await harness.service.reply(
      "conversation-malformed-confirmation",
      "email d.naymow13@gmail.com",
    );
    await harness.service.reply(
      "conversation-malformed-confirmation",
      "подтверждаю",
    );

    assert.equal(harness.reservations.length, 1);
    assert.equal(
      (harness.published.at(-1) as { bookingUrl?: string }).bookingUrl,
      "https://yookassa.test/payment-1",
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("responds naturally to a greeting without treating it as a knowledge query", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-greeting",
      "Какая погода на Марсе?",
    );
    await harness.service.reply("conversation-greeting", "Привет, как дела?");
    assert.equal(
      harness.published.at(-1)?.text,
      "Привет! Спасибо, всё хорошо 🙂 Чем могу помочь?",
    );
    assert.match(
      harness.prompts.at(-1) ?? "",
      /AI-ассистент: Не могу подсказать погоду на Марсе/u,
    );
    assert.match(
      harness.prompts[0] ?? "",
      /Веди себя как хороший мальчик, по всем деталям Алсмы отвечай только проверенной информацией из документации и тулов Алсмы\./u,
    );
    assert.match(
      harness.prompts.at(-1) ?? "",
      /На обычное приветствие отвечай приветливо/u,
    );
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /база знаний|менеджер/u,
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("acknowledges an unknown fact without repeating a canned handoff", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-unknown",
      "Какая погода на Марсе?",
    );
    assert.match(
      harness.published.at(-1)?.text ?? "",
      /не могу подсказать погоду на Марсе/iu,
    );
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /передам вопрос менеджеру/u,
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("leaves check-in and check-out answers to the model and available knowledge", async () => {
  const harness = createHarness();
  try {
    await harness.service.reply(
      "conversation-check-in-out",
      "Во сколько у вас заезд и выезд?",
    );
    assert.equal(harness.prompts.length, 1);
    assert.match(
      harness.prompts[0] ?? "",
      /База знаний:\nНет подходящей статьи/u,
    );
    assert.doesNotMatch(
      harness.published.at(-1)?.text ?? "",
      /заезд — в 16:00/u,
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("TravelLine hands off checkout without collecting contacts or creating an Eptera reservation", async () => {
  const harness = createHarness({ travelLine: true });
  try {
    await harness.service.reply(
      "tl-test",
      "Да, бронируйте с 2026-10-13 по 2026-10-15, 1 взрослый",
    );
    assert.equal(harness.reservations.length, 0);
    assert.equal(
      harness.published.at(-1)?.bookingUrl,
      "https://alsma.ru/booking?date=2026-10-13&nights=2&adults=1&children=0",
    );
    assert.ok(harness.prompts.some((prompt) => prompt.includes("TravelLine")));
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("TravelLine multi-room requests receive a checkout link without an unsupported search", async () => {
  const harness = createHarness({ travelLine: true, requestedRoomCount: 2 });
  try {
    await harness.service.reply(
      "tl-multi",
      "Нужен номер, точнее два номера на 13–15 октября",
    );
    assert.equal(harness.bookingSearches.length, 0);
    assert.equal(harness.reservations.length, 0);
    assert.match(
      harness.published.at(-1)?.bookingUrl ?? "",
      /^https:\/\/alsma\.ru\/booking\?/u,
    );
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("TravelLine uses valid model criteria for the first checkout and preserves them for later link requests", async () => {
  const harness = createHarness({ travelLine: true });
  try {
    await harness.service.reply("tl-initial", "Создавай");
    assert.match(
      harness.published.at(-1)?.bookingUrl ?? "",
      /^https:\/\/alsma\.ru\/booking\?/u,
    );
    await harness.service.reply("tl-initial", "Пришлите ссылку на оформление");
    assert.match(
      harness.published.at(-1)?.bookingUrl ?? "",
      /date=2026-10-13/u,
    );
    assert.equal(harness.reservations.length, 0);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("TravelLine link handoff recognizes Russian adult counts in an existing conversation", async () => {
  const harness = createHarness({
    travelLine: true,
    initialDetails: {
      bookingProvider: "travelline",
      bookingContext: {
        checkInDate: "2026-12-01",
        checkOutDate: "2026-12-03",
        roomCount: 2,
        childAges: [],
      },
    },
  });
  try {
    await harness.service.reply(
      "tl-russian-count",
      "Для четырёх взрослых пришлите ссылку на оформление",
    );
    assert.match(harness.published.at(-1)?.bookingUrl ?? "", /adults=4/u);
    assert.ok(
      harness.prompts.some((prompt) => prompt.includes('"roomCount":2')),
    );
    assert.equal(harness.reservations.length, 0);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("skips a superseded guest turn before querying the model", async () => {
  const harness = createHarness({ travelLine: true });
  try {
    await harness.service.reply(
      "edited-turn",
      "Нужен номер",
      "site",
      async () => false,
    );
    assert.equal(harness.requestBodies.length, 0);
    assert.equal(harness.published.length, 0);
    assert.equal(harness.bookingSearches.length, 0);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});

test("does not search or send an obsolete response after a message edit or manager takeover", async () => {
  const harness = createHarness({ travelLine: true });
  const modelFetch = globalThis.fetch;
  let current = true;
  globalThis.fetch = async (...args) => {
    const response = await modelFetch(...args);
    current = false;
    return response;
  };
  try {
    await harness.service.reply(
      "edited-in-flight",
      "Нужен номер",
      "site",
      async () => current,
    );
    assert.equal(harness.requestBodies.length, 1);
    assert.equal(harness.bookingSearches.length, 0);
    assert.equal(harness.published.length, 0);
  } finally {
    globalThis.fetch = harness.originalFetch;
  }
});
