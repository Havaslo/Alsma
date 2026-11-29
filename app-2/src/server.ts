import { createApp } from "./app.js";
import { createAdminPushRepository } from "./features/admin-push/admin-push.repository.js";
import { createAdminPushService } from "./features/admin-push/admin-push.service.js";
import { createContentPlanPublishingService } from "./features/content-factory/content-plan-publishing.service.js";
import { createInstagramPublishingService } from "./features/instagram-publishing/instagram-publishing.service.js";
import { createMaxBotClient } from "./features/max-bot/max-bot.client.js";
import { createTelegramBotClient } from "./features/telegram/telegram-bot.client.js";
import { createTravelLineService } from "./features/travelline/travelline.service.js";
import { createVkPhotoConnectionService } from "./features/vk/vk-photo-connection.service.js";
import { createVkClient } from "./features/vk/vk.client.js";
import { attachAdminRealtime } from "./features/voice-agent/admin-realtime.js";
import { attachVoiceAgentRealtime } from "./features/voice-agent/voice-agent.realtime.js";
import { readConfig } from "./lib/config.js";
import { createDatabase } from "./lib/database/database.js";
import { runDatabaseMigrations } from "./lib/database/migrations.js";
import { createLogger } from "./lib/logger.js";
import { createManagedStorage } from "./lib/storage/managed-storage.js";

const host = "0.0.0.0";
const databaseRetryDelayMilliseconds = 5_000;
const voiceRetentionMilliseconds = 30 * 24 * 60 * 60 * 1_000;

const wait = async (milliseconds: number): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
};

const start = async (): Promise<void> => {
  const config = readConfig();
  const logger = createLogger();
  const database = createDatabase(config.databaseUrl);
  const managedStorage = createManagedStorage(config.managedStorage);
  const maxClient = createMaxBotClient({
    logger,
    token: config.maxBot.token,
  });
  const telegramClient = createTelegramBotClient({
    logger,
    proxyKey: config.telegram.proxyKey,
    proxyUrl: config.telegram.proxyUrl,
    token: config.telegram.token,
  });
  const vkPhotoConnection = createVkPhotoConnectionService({
    database,
    configuration: config.vk.photoOAuth,
    allowedOrigins: config.corsAllowedOrigins,
    groupId: config.vk.groupId,
    communityToken: config.vk.accessToken,
    fallbackPhotoToken: config.vk.photoUploadAccessToken,
    logger,
  });
  const vkClient = createVkClient({
    accessToken: config.vk.accessToken,
    getPhotoUploadAccessToken: vkPhotoConnection.getToken,
    refreshPhotoUploadAccessToken: vkPhotoConnection.refreshRejectedToken,
    logger,
  });
  const instagramPublishing = createInstagramPublishingService({
    configuration: config.instagramPublishing,
    database,
    logger,
    managedStorage,
  });
  const contentPlanPublishing = createContentPlanPublishingService({
    database,
    // Scheduling is available in preview, but only production starts the
    // delivery worker. Both environments share the queue/database.
    enabled: true,
    instagram: instagramPublishing,
    logger,
    managedStorage,
    max: maxClient,
    maxPublishChatId: config.maxBot.publishChatId,
    telegram: telegramClient,
    telegramPublishChatId: config.telegram.publishChatId,
    vk: vkClient,
    vkGroupId: config.vk.groupId,
  });
  const app = createApp({
    aiGatewayOpenai: config.aiGatewayOpenai,
    corsAllowedOrigins: config.corsAllowedOrigins,
    database,
    logger,
    travelLine: config.travelLine,
    epteraEnabled: config.epteraEnabled,
    epteraApiKey: config.epteraApiKey,
    epteraHotelId: config.epteraHotelId,
    epteraPaymentLoginToken: config.epteraPaymentLoginToken,
    epteraReservationLoginToken: config.epteraReservationLoginToken,
    managedStorage,
    openaiApiKey: config.openaiApiKey,
    openaiBaseUrl: config.openaiBaseUrl,
    openaiSip: config.openaiSip,
    voiceConfigurationSecret: config.voiceConfigurationSecret,
    adminPush: config.adminPush,
    maxBot: config.maxBot,
    maxClient,
    vkClient,
    vkPhotoConnection,
    contentPlanPublishing,
    vk: config.vk,
    yooKassaSecretKey: config.yooKassaSecretKey,
    yooKassaShopId: config.yooKassaShopId,
    voiceIntegration: config.voiceIntegration,
    mailRu: config.mailRu,
    instagramPublishing: config.instagramPublishing,
    environment: config.nodeEnv,
  });
  const server = app.listen(config.port, host, () => {
    logger.info({ host, port: config.port }, "Backend server started");
  });
  const adminPush = createAdminPushService(
    createAdminPushRepository(database),
    config.adminPush,
    logger,
  );
  let stopAdminPush: () => void = () => undefined;
  let stopContentPlanPublishing: () => void = () => undefined;
  attachVoiceAgentRealtime(server, {
    apiKey: config.openaiApiKey,
    availability:
      config.travelLine.enabled && !config.travelLine.salesPaused
        ? createTravelLineService(config.travelLine)
        : undefined,
    database,
    eptera: {
      apiKey: config.epteraApiKey,
      enabled: !config.travelLine.salesPaused && config.epteraEnabled,
      hotelId: config.epteraHotelId,
    },
    logger,
    openaiBaseUrl: config.openaiBaseUrl,
  });
  attachAdminRealtime(server, {
    apiKey: config.openaiApiKey,
    baseUrl: config.openaiBaseUrl,
    database,
    logger,
  });
  const keepDatabaseReady = async (): Promise<void> => {
    for (;;) {
      try {
        await runDatabaseMigrations(database);
        logger.info("Managed database is ready and migrations are applied");
        stopAdminPush = adminPush.start();
        if (config.nodeEnv === "production")
          stopContentPlanPublishing =
            contentPlanPublishing.startProductionScheduler();
        return;
      } catch (error) {
        logger.error(
          {
            error: error instanceof Error ? error.message : "Unknown error",
          },
          "Managed database is unavailable; retrying migration startup",
        );
        await wait(databaseRetryDelayMilliseconds);
      }
    }
  };
  void keepDatabaseReady();
  const purgeExpiredVoiceCalls = async (): Promise<void> => {
    try {
      const cutoff = new Date(Date.now() - voiceRetentionMilliseconds);
      const expired = await database.client.voiceCall.findMany({
        where: { createdAt: { lt: cutoff } },
        select: { agentAudioObjectId: true, recordingObjectId: true },
      });
      for (const call of expired) {
        if (call.recordingObjectId)
          await managedStorage
            .deleteObject(call.recordingObjectId)
            .catch(() => undefined);
        if (call.agentAudioObjectId)
          await managedStorage
            .deleteObject(call.agentAudioObjectId)
            .catch(() => undefined);
      }
      await database.client.voiceCall.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : "Unknown error" },
        "Voice call retention cleanup failed",
      );
    }
  };
  const retentionTimer = setInterval(
    () => void purgeExpiredVoiceCalls(),
    60 * 60 * 1_000,
  );
  void purgeExpiredVoiceCalls();
  let isShuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    clearInterval(retentionTimer);
    stopAdminPush();
    stopContentPlanPublishing();
    logger.info({ signal }, "Backend server stopping");
    server.close((serverError) => {
      void database
        .close()
        .catch(() => {
          logger.error("Database connection shutdown failed");
          process.exitCode = 1;
        })
        .finally(() => {
          if (serverError) {
            logger.error("Backend server shutdown failed");
            process.exitCode = 1;
          }
        });
    });
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
};

void start().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : "Unknown startup error.";
  process.stderr.write(`Backend startup failed: ${message}\n`);
  process.exitCode = 1;
});
