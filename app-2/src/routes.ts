import { type RequestHandler, Router } from "express";
import type { Logger } from "pino";

import { createAdminAuthRouter } from "./features/admin-auth/admin-auth.routes.js";
import { createAdminLeadsRouter } from "./features/admin-leads/admin-leads.routes.js";
import { createAdminOperationsRouter } from "./features/admin-operations/admin-operations.routes.js";
import { createAdminPushRouter } from "./features/admin-push/admin-push.routes.js";
import type { AdminPushConfiguration } from "./features/admin-push/admin-push.types.js";
import {
  createAdminIntegrationsStatusRouter,
  createAdminSettingsRouter,
} from "./features/admin-settings/admin-settings.routes.js";
import { createAgentScenariosRouter } from "./features/agent-scenarios/agent-scenarios.routes.js";
import { createAiAgentService } from "./features/agent/agent.service.js";
import { createBookingRepository } from "./features/booking/booking.repository.js";
import { createBookingRouter } from "./features/booking/booking.routes.js";
import { createBookingService } from "./features/booking/booking.service.js";
import { createEpteraClient } from "./features/booking/eptera.client.js";
import { createGuestBookingSyncService } from "./features/booking/guest-booking-sync.service.js";
import { createYooKassaClient } from "./features/booking/yookassa.client.js";
import { createChatRouter } from "./features/chat/chat.routes.js";
import { createChatService } from "./features/chat/chat.service.js";
import { createContentFactoryRouter } from "./features/content-factory/content-factory.routes.js";
import type { ContentPlanPublishingService } from "./features/content-factory/content-plan-publishing.service.js";
import { createGuestAuthRouter } from "./features/guest-auth/guest-auth.routes.js";
import type { InstagramPublishingConfiguration } from "./features/instagram-publishing/instagram-connection.service.js";
import { createInstagramPublishingRouter } from "./features/instagram-publishing/instagram-publishing.routes.js";
import { createKnowledgeBaseRouter } from "./features/knowledge-base/knowledge-base.routes.js";
import { createLeadsRouter } from "./features/leads/leads.routes.js";
import type { MaxBotClient } from "./features/max-bot/max-bot.client.js";
import { createMaxBotRouter } from "./features/max-bot/max-bot.routes.js";
import { createMediaRouter } from "./features/media/media.routes.js";
import { expireServicePaymentHolds } from "./features/services/service-payments.js";
import { createServicesRouter } from "./features/services/services.routes.js";
import { createSiteContentRouter } from "./features/site-content/site-content.routes.js";
import { createSystemRouter } from "./features/system/system.routes.js";
import { createTravelLineSyncService } from "./features/travelline/travelline-sync.service.js";
import {
  createTravelLineAdminRouter,
  createTravelLineRouter,
} from "./features/travelline/travelline.routes.js";
import { createTravelLineService } from "./features/travelline/travelline.service.js";
import type { TravelLineConfiguration } from "./features/travelline/travelline.service.js";
import { createVkDirectFactoryTestRouter } from "./features/vk/vk-direct-factory-test.js";
import { createVkPhotoConnectionRouter } from "./features/vk/vk-photo-connection.routes.js";
import type { VkPhotoConnectionService } from "./features/vk/vk-photo-connection.service.js";
import { createVkTestPhotoUploadRouter } from "./features/vk/vk-test-photo-upload.js";
import type { VkClient } from "./features/vk/vk.client.js";
import { createVkRouter } from "./features/vk/vk.routes.js";
import { createVoiceAgentRepository } from "./features/voice-agent/voice-agent.repository.js";
import { createVoiceAgentRouter } from "./features/voice-agent/voice-agent.routes.js";
import { transcribeMangoRecording } from "./features/voice-agent/voice-agent.transcription.js";
import type { Database } from "./lib/database/database.js";
import type { ManagedStorage } from "./lib/storage/managed-storage.js";

type CreateApiRouterOptions = {
  readonly aiGatewayOpenai: {
    readonly apiKey?: string;
    readonly baseUrl?: string;
  };
  readonly corsAllowedOrigins: readonly string[];
  readonly database: Database;
  readonly travelLine?: TravelLineConfiguration;
  readonly epteraEnabled?: boolean;
  readonly epteraApiKey?: string;
  readonly epteraHotelId?: string;
  readonly epteraPaymentLoginToken?: string;
  readonly epteraReservationLoginToken?: string;
  readonly openaiApiKey?: string;
  readonly openaiBaseUrl?: string;
  readonly openaiSip: {
    readonly apiKey?: string;
    readonly baseUrl: string;
    readonly webhookSecret?: string;
  };
  readonly voiceConfigurationSecret?: string;
  readonly adminPush: AdminPushConfiguration;
  readonly maxBot: {
    readonly token?: string;
    readonly webhookSecret?: string;
    readonly webhookUrl?: string;
    readonly siteUrl?: string;
    readonly publishChatId?: string;
  };
  readonly maxClient: MaxBotClient;
  readonly vkClient: VkClient;
  readonly vkPhotoConnection?: VkPhotoConnectionService;
  readonly contentPlanPublishing: ContentPlanPublishingService;
  readonly vk: {
    readonly accessToken?: string;
    readonly groupId?: string;
    readonly callbackSecret?: string;
    readonly confirmationCode?: string;
  };
  readonly yooKassaShopId?: string;
  readonly voiceIntegration: {
    readonly mangoApiBaseUrl?: string;
    readonly mangoApiKey?: string;
    readonly mangoApiSalt?: string;
    readonly mangoConfigured: boolean;
    readonly publicWebhookConfigured: boolean;
  };
  readonly yooKassaSecretKey?: string;
  readonly logger: Logger;
  readonly managedStorage: ManagedStorage;
  readonly mailRu: { readonly email?: string; readonly password?: string };
  readonly instagramPublishing: InstagramPublishingConfiguration;
  readonly environment: "development" | "production" | "test";
};

export const createApiRouter = ({
  aiGatewayOpenai,
  corsAllowedOrigins,
  database,
  travelLine,
  epteraEnabled = true,
  epteraApiKey,
  epteraHotelId,
  epteraPaymentLoginToken,
  epteraReservationLoginToken,
  logger,
  managedStorage,
  openaiApiKey,
  openaiBaseUrl,
  openaiSip,
  voiceConfigurationSecret,
  adminPush,
  maxBot,
  maxClient,
  vkClient,
  vkPhotoConnection,
  contentPlanPublishing,
  vk,
  yooKassaSecretKey,
  yooKassaShopId,
  voiceIntegration,
  mailRu,
  instagramPublishing,
  environment,
}: CreateApiRouterOptions): Router => {
  const router = Router();
  if (vkPhotoConnection)
    router.use(
      "/vk-photo-connection",
      createVkPhotoConnectionRouter(database, vkPhotoConnection),
    );
  if (vkPhotoConnection)
    router.use(
      "/vk-photo-diagnostics",
      createVkDirectFactoryTestRouter(
        database,
        managedStorage,
        logger,
        vkPhotoConnection.getToken,
        false,
      ),
    );
  if (environment === "development") {
    router.use("/vk-test-photo-upload", createVkTestPhotoUploadRouter());
  }
  // Authenticated test publisher is fixed to Black Turtle and its separate key.
  // Keep the production photo-diagnostics route preparation-only.
  if (vkPhotoConnection || environment === "development") {
    router.use(
      "/vk-factory-test",
      createVkDirectFactoryTestRouter(
        database,
        managedStorage,
        logger,
        vkPhotoConnection?.getToken,
      ),
    );
  }
  const chat = createChatService(database);
  const travelLineService = createTravelLineService(
    travelLine ?? { enabled: false },
  );
  const travelLineSync = createTravelLineSyncService(
    database,
    travelLineService,
    logger,
  );
  router.use(
    "/travelline",
    createTravelLineRouter(database, travelLineService, travelLineSync),
  );
  router.use(
    "/admin/travelline",
    createTravelLineAdminRouter(database, travelLineService, travelLineSync),
  );
  const eptera = createEpteraClient({
    apiKey: epteraApiKey,
    enabled: epteraEnabled && !travelLineService.enabled,
    hotelId: epteraHotelId,
    paymentLoginToken: epteraPaymentLoginToken,
    reservationLoginToken: epteraReservationLoginToken,
  });
  const guestBookingSync = createGuestBookingSyncService(
    database,
    eptera,
    logger,
  );
  const yookassa = createYooKassaClient({
    secretKey: yooKassaSecretKey,
    shopId: yooKassaShopId,
  });
  const booking = createBookingService(
    createBookingRepository(database),
    eptera,
    yookassa,
  );
  const salesPaused = Boolean(travelLineService.configuration.salesPaused);
  const agentBooking = travelLineService.enabled
    ? {
        ...booking,
        offers: async (input: Parameters<typeof booking.offers>[0]) => ({
          offers: await travelLineService.getOffers(input),
          search: input,
        }),
      }
    : booking;
  const agent = createAiAgentService({
    apiKey: openaiApiKey,
    baseUrl: openaiBaseUrl,
    bookingUrl: "",
    epteraEnabled: !salesPaused && (epteraEnabled || travelLineService.enabled),
    travelLine:
      !salesPaused && travelLineService.enabled ? travelLineService : undefined,
    travelLineSiteBookingUrl: "https://alsma.ru/booking",
    chat,
    database,
    booking: agentBooking,
    bookingReturnUrl: maxBot.siteUrl
      ? new URL("/booking/return", maxBot.siteUrl).toString()
      : "https://alsma.ru/booking/return",
    logger,
  });
  router.use(createSystemRouter({ database }));
  router.use("/admin/auth", createAdminAuthRouter(database));
  router.use("/admin/push", createAdminPushRouter(database, adminPush, logger));
  router.use("/admin/site-leads", createAdminLeadsRouter(database));
  router.use(
    "/admin",
    createAdminOperationsRouter(
      database,
      managedStorage,
      {
        apiKey: voiceIntegration.mangoApiKey,
        salt: voiceIntegration.mangoApiSalt,
      },
      openaiApiKey &&
        openaiBaseUrl &&
        voiceIntegration.mangoApiKey &&
        voiceIntegration.mangoApiSalt
        ? ({ callId, recordingId }) =>
            transcribeMangoRecording({
              mangoApiKey: voiceIntegration.mangoApiKey!,
              callId,
              openaiBaseUrl,
              openaiApiKey,
              recordingId,
              repository: createVoiceAgentRepository(database),
              salt: voiceIntegration.mangoApiSalt!,
            })
        : undefined,
    ),
  );
  router.use("/admin/settings", createAdminSettingsRouter(database));
  router.use(
    "/admin/integrations",
    createAdminIntegrationsStatusRouter(database, {
      ai: Boolean(openaiApiKey && openaiBaseUrl),
      travelline: travelLineService.enabled,
      eptera:
        !travelLineService.enabled &&
        epteraEnabled &&
        Boolean(epteraApiKey && epteraHotelId),
      max: Boolean(maxBot.token),
      vk: Boolean(
        vk.accessToken &&
        vk.groupId &&
        vk.callbackSecret &&
        vk.confirmationCode,
      ),
      yookassa: Boolean(yooKassaShopId && yooKassaSecretKey),
    }),
  );
  router.use("/admin/agent-scenarios", createAgentScenariosRouter(database));
  router.use(
    "/auth",
    createGuestAuthRouter(
      database,
      mailRu,
      async (userId) => {
        await guestBookingSync.syncUserBookings(userId);
        await travelLineSync.syncUserBookings(userId);
      },
      () =>
        expireServicePaymentHolds(database.client, yookassa).then(
          () => undefined,
        ),
    ),
  );
  if (salesPaused) {
    const salesUnavailable: RequestHandler = (_request, response) => {
      response
        .status(503)
        .json({
          code: "BOOKING_SALES_PAUSED",
          message: "Онлайн-бронирование временно недоступно.",
        });
    };
    router.get(
      ["/booking/offers", "/booking/calendar-prices"],
      salesUnavailable,
    );
    router.post("/booking/reservations", salesUnavailable);
  }
  router.use(
    "/booking",
    createBookingRouter(agentBooking, yookassa, logger, database),
  );
  router.use("/chat", createChatRouter(database, chat, agent));
  router.use(
    "/max",
    createMaxBotRouter({
      agent,
      chat,
      database,
      logger,
      max: maxClient,
      publishChatId: maxBot.publishChatId,
      webhookSecret: maxBot.webhookSecret,
      webhookUrl: maxBot.webhookUrl,
      siteUrl: maxBot.siteUrl,
    }),
  );
  router.use(
    "/vk",
    createVkRouter({
      agent,
      chat,
      database,
      groupId: vk.groupId,
      callbackSecret: vk.callbackSecret,
      confirmationCode: vk.confirmationCode,
      logger,
      vk: vkClient,
    }),
  );
  router.use("/site-leads", createLeadsRouter(database));
  router.use("/site-content", createSiteContentRouter(database));
  router.use(
    "/instagram-publishing",
    createInstagramPublishingRouter({
      allowedOrigins: corsAllowedOrigins,
      configuration: instagramPublishing,
      database,
      environment,
      logger,
    }),
  );
  router.use(
    "/services",
    createServicesRouter(database, yookassa, corsAllowedOrigins),
  );
  router.use(
    "/admin/content-factory",
    createContentFactoryRouter(
      database,
      managedStorage,
      aiGatewayOpenai,
      logger,
      contentPlanPublishing,
    ),
  );
  router.use("/media", createMediaRouter(database, managedStorage));
  router.use("/admin/knowledge-base", createKnowledgeBaseRouter(database));
  router.get("/voice-agent/readiness", (_request, response) =>
    response.json({
      provider: "mango",
      mangoConfigured: voiceIntegration.mangoConfigured,
      aiGatewayConfigured: Boolean(openaiApiKey && openaiBaseUrl),
      realtimeWebSocketConfigured: Boolean(openaiApiKey && openaiBaseUrl),
      sipCallsApiSupported: true,
      sipIngressReady: Boolean(openaiSip.apiKey && openaiSip.webhookSecret),
      sipLimitation: openaiSip.apiKey
        ? undefined
        : "Прямой OpenAI SIP не настроен.",
      publicWebhookConfigured: voiceIntegration.publicWebhookConfigured,
      callbackRequestsEnabled: true,
    }),
  );
  router.use(
    "/voice-agent",
    createVoiceAgentRouter(
      database,
      openaiApiKey,
      openaiBaseUrl,
      {
        apiKey: epteraApiKey,
        enabled: !salesPaused && epteraEnabled,
        hotelId: epteraHotelId,
      },
      {
        mangoApiKey: voiceIntegration.mangoApiKey,
        mangoApiSalt: voiceIntegration.mangoApiSalt,
      },
      openaiSip,
      voiceConfigurationSecret,
      logger,
      managedStorage,
      !salesPaused && travelLineService.enabled ? travelLineService : undefined,
    ),
  );
  return router;
};
