import { randomUUID } from "node:crypto";

import type { Database } from "../../lib/database/database.js";
import { HttpError } from "../../lib/http/http-error.js";

export type ChatMessage = {
  readonly type: "message";
  readonly id: string;
  readonly conversationId: string;
  readonly author: "guest" | "agent" | "manager";
  readonly text: string;
  readonly createdAt: string;
  readonly editedAt?: string;
  readonly bookingUrl?: string;
  readonly externalId?: string;
};

export type ChatStatus = {
  readonly type: "status";
  readonly conversationId: string;
  readonly status: "thinking" | "checking_availability" | "composing" | "idle";
  readonly label: string;
};

export type ChatEvent = ChatMessage | ChatStatus;
type Subscriber = (event: ChatEvent) => void;
type ChatAuthor = ChatMessage["author"];

const subscribers = new Map<string, Set<Subscriber>>();
const globalSubscribers = new Set<Subscriber>();

const toMessage = (message: {
  id: string;
  conversationId: string;
  author: string;
  text: string;
  bookingUrl: string | null;
  externalId: string | null;
  createdAt: Date;
  editedAt?: Date | null;
}): ChatMessage => ({
  type: "message",
  id: message.id,
  conversationId: message.conversationId,
  author: message.author as ChatAuthor,
  text: message.text,
  createdAt: message.createdAt.toISOString(),
  ...(message.editedAt ? { editedAt: message.editedAt.toISOString() } : {}),
  ...(message.bookingUrl ? { bookingUrl: message.bookingUrl } : {}),
  ...(message.externalId ? { externalId: message.externalId } : {}),
});

export const createChatService = (database: Database) => {
  const emit = (conversationId: string, event: ChatEvent) => {
    subscribers.get(conversationId)?.forEach((subscriber) => subscriber(event));
    globalSubscribers.forEach((subscriber) => subscriber(event));
  };

  const publish = async (
    conversationId: string,
    author: ChatAuthor,
    text: string,
    bookingUrl?: string,
    externalId?: string,
  ) => {
    const message = await database.client.$transaction(async (transaction) => {
      const created = externalId
        ? await transaction.chatMessage.upsert({
            where: {
              conversationId_externalId: { conversationId, externalId },
            },
            create: { author, bookingUrl, conversationId, externalId, text },
            update: {},
          })
        : await transaction.chatMessage.create({
            data: { author, bookingUrl, conversationId, text },
          });
      await transaction.adminRequest.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      });
      return created;
    });
    const event = toMessage(message);
    emit(conversationId, event);
    return event;
  };

  return {
    list: async (conversationId?: string) =>
      (
        await database.client.chatMessage.findMany({
          ...(conversationId ? { where: { conversationId } } : {}),
          orderBy: { createdAt: conversationId ? "asc" : "desc" },
          ...(conversationId ? {} : { take: 100 }),
        })
      ).map(toMessage),
    publish,
    edit: async (input: {
      conversationId: string;
      id: string;
      author: "guest" | "manager";
      text: string;
      expectedText: string;
      expectedEditedAt: string | null;
    }) => {
      const message = await database.client.$transaction(
        async (transaction) => {
          const request = await transaction.adminRequest.findUnique({
            where: { id: input.conversationId },
            select: { details: true },
          });
          const details =
            request?.details &&
            typeof request.details === "object" &&
            !Array.isArray(request.details)
              ? request.details
              : {};
          if (details.source !== "Сайт")
            throw new HttpError(
              403,
              "CHAT_EDIT_DENIED",
              "Изменение доступно только для сообщений чата сайта.",
            );
          const changed = await transaction.chatMessage.updateMany({
            where: {
              id: input.id,
              conversationId: input.conversationId,
              author: input.author,
              externalId: null,
              text: input.expectedText,
              editedAt: input.expectedEditedAt
                ? new Date(input.expectedEditedAt)
                : null,
            },
            data: { text: input.text, editedAt: new Date() },
          });
          if (!changed.count)
            throw new HttpError(
              409,
              "CHAT_EDIT_CONFLICT",
              "Сообщение уже изменено или недоступно для редактирования. Обновите чат.",
            );
          const edited = await transaction.chatMessage.findUniqueOrThrow({
            where: { id: input.id },
          });
          const latestGuest = await transaction.chatMessage.findFirst({
            where: { conversationId: input.conversationId, author: "guest" },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          });
          await transaction.adminRequest.update({
            where: { id: input.conversationId },
            data: {
              updatedAt: new Date(),
              ...(input.author === "guest"
                ? {
                    ...(latestGuest?.id === input.id
                      ? { description: input.text }
                      : {}),
                    details: {
                      ...details,
                      chatRevision: randomUUID(),
                      bookingContext: null,
                      bookingPreparation: null,
                      availabilityOffers: [],
                    },
                  }
                : {}),
            },
          });
          return edited;
        },
      );
      const event = toMessage(message);
      emit(input.conversationId, event);
      return event;
    },
    importMessage: async (
      conversationId: string,
      author: ChatAuthor,
      text: string,
      externalId: string,
      createdAt?: Date,
    ) =>
      database.client.chatMessage.upsert({
        where: {
          conversationId_externalId: { conversationId, externalId },
        },
        create: {
          author,
          conversationId,
          createdAt,
          externalId,
          text,
        },
        update: {},
      }),
    publishStatus: (
      conversationId: string,
      status: ChatStatus["status"],
      label: string,
    ) =>
      emit(conversationId, { type: "status", conversationId, status, label }),
    subscribe: (conversationId: string, subscriber: Subscriber) => {
      const set = subscribers.get(conversationId) ?? new Set<Subscriber>();
      set.add(subscriber);
      subscribers.set(conversationId, set);
      return () => {
        set.delete(subscriber);
        if (!set.size) subscribers.delete(conversationId);
      };
    },
    subscribeAll: (subscriber: Subscriber) => {
      globalSubscribers.add(subscriber);
      return () => globalSubscribers.delete(subscriber);
    },
  };
};

export type ChatService = ReturnType<typeof createChatService>;
