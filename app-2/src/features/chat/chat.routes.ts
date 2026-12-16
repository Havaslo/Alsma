import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { Database } from "../../lib/database/database.js";
import { HttpError } from "../../lib/http/http-error.js";
import { validateRequest } from "../../lib/http/validate-request.js";
import { createLegalAcceptance } from "../../lib/legal/consent.js";
import {
  createRequireAdmin,
  createRequireAdminPermission,
} from "../admin-auth/admin-auth.middleware.js";
import { createAdminAuthRepository } from "../admin-auth/admin-auth.repository.js";
import { createAdminAuthService } from "../admin-auth/admin-auth.service.js";
import type { AiAgentService } from "../agent/agent.service.js";
import type { ChatMessage, ChatService } from "./chat.service.js";

const agentUnavailableMessage =
  "Извините, сейчас не удалось подготовить ответ. Попробуйте, пожалуйста, отправить сообщение ещё раз немного позже.";

const conversationSchema = z.object({
  conversationId: z.string().uuid(),
});
const guestMessageSchema = conversationSchema.extend({
  contact: z.string().trim().min(3).max(50),
  legalAcceptance: z.object({
    accepted: z.literal(true),
    pageUrl: z.string().url().max(2_000),
  }),
  requester: z.string().trim().min(2).max(255),
  text: z.string().trim().min(1).max(2_000),
});
const managerMessageSchema = conversationSchema.extend({
  text: z.string().trim().min(1).max(2_000),
});
const editMessageSchema = conversationSchema.extend({
  text: z.string().trim().min(1).max(2_000),
  expectedText: z.string().min(1).max(2_000),
  expectedEditedAt: z.iso.datetime().nullable(),
});
const messageParamsSchema = z.object({ messageId: z.string().uuid() });
const modeSchema = conversationSchema.extend({
  mode: z.enum(["agent", "manager"]),
});
type ChatMode = z.infer<typeof modeSchema>["mode"];
const readDetails = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const readChatMode = (value: unknown): ChatMode =>
  readDetails(value).chatMode === "manager" ? "manager" : "agent";
const readManagerRequested = (value: unknown) =>
  readDetails(value).managerRequested === true;
const isSiteAgentActive = async (database: Database) => {
  const setting = await database.client.appSetting.findUnique({
    where: { key: "agent.settings" },
    select: { value: true },
  });
  const value = readDetails(setting?.value);
  return value.enabled !== false && value.site !== false;
};
const assertPublicConversation = async (
  database: Database,
  id: string,
  allowMissing = false,
) => {
  const request = await database.client.adminRequest.findUnique({
    where: { id },
    select: { details: true },
  });
  const details = readDetails(request?.details);
  if (!request && !allowMissing)
    throw new HttpError(404, "CHAT_NOT_FOUND", "Чат не найден.");
  // VK/MAX conversations are never exposed through the guest API. Their
  // history is available only through the authenticated admin chat routes.
  if (request && details.source !== "Сайт")
    throw new HttpError(
      403,
      "CHAT_ACCESS_DENIED",
      "Чат доступен только его владельцу.",
    );
  return request;
};
const writeEvent = (
  response: { write: (value: string) => void },
  payload: unknown,
) => response.write(`data: ${JSON.stringify(payload)}\n\n`);
const stream = (chat: ChatService, conversationId: string, response: any) => {
  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Cache-Control", "no-cache");
  response.setHeader("Connection", "keep-alive");
  response.flushHeaders?.();
  writeEvent(response, { type: "ready" });
  const unsubscribe = chat.subscribe(conversationId, (message) =>
    writeEvent(response, message),
  );
  const heartbeat = setInterval(
    () => response.write(": heartbeat\n\n"),
    25_000,
  );
  response.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
};

export const createChatRouter = (
  database: Database,
  chat: ChatService,
  agent: AiAgentService,
): Router => {
  const router = Router();
  const getMode = async (conversationId: string): Promise<ChatMode> => {
    const request = await database.client.adminRequest.findUnique({
      where: { id: conversationId },
      select: { details: true },
    });
    return readChatMode(request?.details);
  };
  const setMode = async (
    conversationId: string,
    mode: ChatMode,
    managerRequested = false,
  ) => {
    const request = await database.client.adminRequest.findUnique({
      where: { id: conversationId },
      select: { details: true },
    });
    if (!request) return;
    await database.client.adminRequest.update({
      where: { id: conversationId },
      data: {
        details: {
          ...readDetails(request.details),
          chatRevision: randomUUID(),
          chatMode: mode,
          managerRequested,
        },
      },
    });
  };
  const isCurrent = async (message: ChatMessage, revision?: unknown) => {
    const request = await database.client.adminRequest.findUnique({
      where: { id: message.conversationId },
      select: { details: true },
    });
    if (
      revision !== undefined &&
      readDetails(request?.details).chatRevision !== revision
    )
      return false;
    if (
      (await getMode(message.conversationId)) !== "agent" ||
      !(await isSiteAgentActive(database))
    )
      return false;
    const latest = await database.client.chatMessage.findFirst({
      where: { conversationId: message.conversationId, author: "guest" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return (
      latest?.id === message.id &&
      latest.text === message.text &&
      (latest.editedAt?.toISOString() ?? null) === (message.editedAt ?? null)
    );
  };
  const answer = (message: ChatMessage) => {
    void (async () => {
      const request = await database.client.adminRequest.findUnique({
        where: { id: message.conversationId },
        select: { details: true },
      });
      const revision = readDetails(request?.details).chatRevision;
      const current = () => isCurrent(message, revision);
      if (!(await current())) return;
      chat.publishStatus(
        message.conversationId,
        "thinking",
        "Анализирую ваш запрос",
      );
      try {
        const result = await agent.reply(
          message.conversationId,
          message.text,
          "site",
          current,
        );
        if (!(await current())) return;
        if (result?.action === "transfer") {
          await setMode(message.conversationId, "manager", true);
        } else if (!result) {
          await chat.publish(
            message.conversationId,
            "agent",
            agentUnavailableMessage,
          );
        }
      } catch {
        if (!(await current())) return;
        await chat.publish(
          message.conversationId,
          "agent",
          agentUnavailableMessage,
        );
      }
      chat.publishStatus(message.conversationId, "idle", "");
    })().catch(() => undefined);
  };
  router.patch(
    "/messages/:messageId",
    validateRequest({ body: editMessageSchema, params: messageParamsSchema }),
    async (_request, response) => {
      const input = response.locals.input.body;
      await assertPublicConversation(database, input.conversationId);
      const message = await chat.edit({
        ...input,
        id: response.locals.input.params.messageId,
        author: "guest",
      });
      response.json({ message });
      // Only the latest guest turn is answered again. Older edits become
      // context for the next turn and never silently repeat a booking action.
      if (await isCurrent(message)) answer(message);
    },
  );
  router.get(
    "/mode",
    validateRequest({ query: conversationSchema }),
    async (_request, response) => {
      await assertPublicConversation(
        database,
        response.locals.input.query.conversationId,
      );
      return response.json({
        mode: await getMode(response.locals.input.query.conversationId),
        managerRequested: await database.client.adminRequest
          .findUnique({
            where: { id: response.locals.input.query.conversationId },
            select: { details: true },
          })
          .then((request) => readManagerRequested(request?.details)),
      });
    },
  );
  router.get(
    "/messages",
    validateRequest({ query: conversationSchema }),
    async (_request, response) => {
      await assertPublicConversation(
        database,
        response.locals.input.query.conversationId,
      );
      response.json({
        items: await chat.list(response.locals.input.query.conversationId),
      });
    },
  );
  router.post(
    "/messages",
    validateRequest({ body: guestMessageSchema }),
    async (_request, response) => {
      const input = response.locals.input.body;
      const existing = await assertPublicConversation(
        database,
        input.conversationId,
        true,
      );
      if (existing && readDetails(existing.details).source !== "Сайт")
        throw new HttpError(403, "CHAT_ACCESS_DENIED", "Чат недоступен.");
      const existingDetails = readDetails(existing?.details);
      const legalAcceptances = Array.isArray(existingDetails.legalAcceptances)
        ? existingDetails.legalAcceptances
        : [];
      const nextDetails = {
        ...existingDetails,
        ...(legalAcceptances.length === 0
          ? {
              legalAcceptances: [
                createLegalAcceptance({
                  action: "site_chat_message_submission",
                  pageUrl: input.legalAcceptance.pageUrl,
                  purpose: "respond_to_customer_chat_request",
                  type: "personal_data_consent",
                }),
              ],
            }
          : {}),
        chatRevision: randomUUID(),
        channelType: "chat",
        source: "Сайт",
      };
      await database.client.adminRequest.upsert({
        where: { id: input.conversationId },
        create: {
          id: input.conversationId,
          category: "Сайт",
          contact: input.contact,
          description: input.text,
          details: nextDetails,
          requester: input.requester,
          status: "new",
          title: "Новое сообщение с сайта",
        },
        update: {
          contact: input.contact,
          description: input.text,
          details: nextDetails,
          requester: input.requester,
          updatedAt: new Date(),
        },
      });
      const published = await chat.publish(
        input.conversationId,
        "guest",
        input.text,
      );
      if (!(await isSiteAgentActive(database))) {
        await setMode(input.conversationId, "manager", true);
        response.status(201).json({
          message: published,
          mode: "manager",
          managerRequested: true,
        });
        return;
      }
      if ((await getMode(input.conversationId)) === "manager") {
        response.status(201).json({ message: published });
        return;
      }
      answer(published);
      response.status(201).json({ message: published });
    },
  );
  router.get(
    "/stream",
    validateRequest({ query: conversationSchema }),
    async (_request, response) => {
      await assertPublicConversation(
        database,
        response.locals.input.query.conversationId,
      );
      stream(chat, response.locals.input.query.conversationId, response);
    },
  );

  const admin = Router();
  admin.use(
    createRequireAdmin(
      createAdminAuthService(createAdminAuthRepository(database)),
    ),
  );
  admin.use(createRequireAdminPermission("requests.access"));
  admin.get(
    "/agent-status",
    createRequireAdminPermission("integrations.access"),
    (_request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.json(agent.gatewayStatus());
    },
  );
  admin.get(
    "/mode",
    validateRequest({ query: conversationSchema }),
    async (_request, response) => {
      const conversationId = response.locals.input.query.conversationId;
      const request = await database.client.adminRequest.findUnique({
        where: { id: conversationId },
        select: { details: true },
      });
      response.json({
        mode: readChatMode(request?.details),
        managerRequested: readManagerRequested(request?.details),
        agentStopped: !(await isSiteAgentActive(database)),
      });
    },
  );
  admin.get(
    "/messages",
    validateRequest({ query: conversationSchema }),
    async (_request, response) =>
      response.json({
        items: await chat.list(response.locals.input.query.conversationId),
      }),
  );
  admin.patch(
    "/messages/:messageId",
    validateRequest({ body: editMessageSchema, params: messageParamsSchema }),
    async (_request, response) => {
      const message = await chat.edit({
        ...response.locals.input.body,
        id: response.locals.input.params.messageId,
        author: "manager",
      });
      response.json({ message });
    },
  );
  admin.post(
    "/mode",
    validateRequest({ body: modeSchema }),
    async (_request, response) => {
      const input = response.locals.input.body;
      await setMode(input.conversationId, input.mode, false);
      response.json({ mode: input.mode });
      if (input.mode === "agent") {
        const messages = await chat.list(input.conversationId);
        const latestGuest = messages
          .filter((message) => message.author === "guest")
          .at(-1);
        if (latestGuest) answer(latestGuest);
      }
    },
  );
  admin.post(
    "/messages",
    validateRequest({ body: managerMessageSchema }),
    async (_request, response) => {
      const input = response.locals.input.body;
      await setMode(input.conversationId, "manager", false);
      response.status(201).json({
        message: await chat.publish(
          input.conversationId,
          "manager",
          input.text,
        ),
      });
    },
  );
  admin.get("/stream", (request, response, next) => {
    const token =
      typeof request.query.token === "string" ? request.query.token : "";
    createAdminAuthService(createAdminAuthRepository(database))
      .me(token)
      .then(() => {
        const conversationId =
          typeof request.query.conversationId === "string"
            ? request.query.conversationId
            : "";
        if (!conversationSchema.safeParse({ conversationId }).success)
          throw new HttpError(
            400,
            "VALIDATION_ERROR",
            "Invalid conversation id.",
          );
        stream(chat, conversationId, response);
      })
      .catch(next);
  });
  router.use("/admin", admin);
  return router;
};
