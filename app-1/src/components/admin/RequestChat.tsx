import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

import { Send } from "lucide-react";

import { EditableChatText } from "@/components/ui/EditableChatText";
import { readAdminSession } from "@/lib/admin/admin-session";
import { apiClient } from "@/lib/api/api-client";

export type RequestChatMessage = {
  readonly id: string;
  readonly conversationId: string;
  readonly author: "guest" | "agent" | "manager";
  readonly text: string;
  readonly createdAt: string;
  readonly editedAt?: string;
  readonly bookingUrl?: string;
  readonly externalId?: string;
};

type RequestChatProps = {
  readonly conversationId: string;
  readonly initialMessages: readonly {
    author: "guest" | "agent" | "manager";
    text: string;
  }[];
  readonly readOnly?: boolean;
};

export const RequestChat = ({
  conversationId,
  initialMessages,
  readOnly = false,
}: RequestChatProps) => {
  const [messages, setMessages] = useState<RequestChatMessage[]>([]);
  const [mode, setMode] = useState<"agent" | "manager">("agent");
  const [managerRequested, setManagerRequested] = useState(false);
  const [agentStopped, setAgentStopped] = useState(false);
  const [agentStatus, setAgentStatus] = useState("");
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const adminHeaders = useMemo(
    () => ({ Authorization: `Bearer ${readAdminSession() ?? ""}` }),
    [],
  );

  useEffect(() => {
    if (readOnly) {
      const fallback = initialMessages.map((message, index) => ({
        ...message,
        id: `initial-${conversationId}-${index}`,
        conversationId,
        createdAt: new Date(0).toISOString(),
      }));
      void apiClient
        .get<{ items: RequestChatMessage[] }>("/chat/admin/messages", {
          params: { conversationId },
          headers: adminHeaders,
        })
        .then(({ data }) => {
          setMessages(
            data.items.length
              ? data.items.filter(
                  (message) => !message.externalId?.startsWith("voice:"),
                )
              : fallback,
          );
        })
        .catch(() => setMessages(fallback));
      return;
    }
    const loadMode = () =>
      apiClient
        .get<{
          mode: "agent" | "manager";
          managerRequested: boolean;
          agentStopped?: boolean;
        }>("/chat/admin/mode", {
          params: { conversationId },
          headers: adminHeaders,
        })
        .then(({ data }) => {
          setMode(data.mode);
          setManagerRequested(data.managerRequested);
          setAgentStopped(Boolean(data.agentStopped));
        });
    void Promise.all([
      apiClient.get<{ items: RequestChatMessage[] }>("/chat/admin/messages", {
        params: { conversationId },
        headers: adminHeaders,
      }),
      apiClient
        .get<{
          mode: "agent" | "manager";
          managerRequested: boolean;
          agentStopped?: boolean;
        }>("/chat/admin/mode", {
          params: { conversationId },
          headers: adminHeaders,
        })
        .then(({ data }) => {
          setMode(data.mode);
          setManagerRequested(data.managerRequested);
          setAgentStopped(Boolean(data.agentStopped));
        }),
    ]).then(([{ data }]) => {
      setMessages(
        data.items.length
          ? data.items.filter(
              (message) => !message.externalId?.startsWith("voice:"),
            )
          : initialMessages.map((message, index) => ({
              ...message,
              id: `initial-${conversationId}-${index}`,
              conversationId,
              createdAt: new Date(0).toISOString(),
            })),
      );
    });
    const loadMessages = async () => {
      const { data } = await apiClient.get<{ items: RequestChatMessage[] }>(
        "/chat/admin/messages",
        { params: { conversationId }, headers: adminHeaders },
      );
      setMessages(
        data.items.filter(
          (message) => !message.externalId?.startsWith("voice:"),
        ),
      );
    };
    const modePoll = window.setInterval(() => {
      void loadMode().catch(() => undefined);
      void loadMessages().catch(() => undefined);
    }, 2_000);
    const events = new EventSource(
      `/api/chat/admin/stream?conversationId=${encodeURIComponent(conversationId)}&token=${encodeURIComponent(readAdminSession() ?? "")}`,
    );
    events.onmessage = (event) => {
      const eventData = JSON.parse(event.data) as
        RequestChatMessage | { type: "status"; label: string };
      if ("type" in eventData && eventData.type === "status") {
        setAgentStatus(eventData.label);
        return;
      }
      const message = eventData as RequestChatMessage;
      if (message.id)
        setMessages((current) =>
          current.some((item) => item.id === message.id)
            ? current.map((item) =>
                item.id === message.id &&
                (message.editedAt ?? message.createdAt) >=
                  (item.editedAt ?? item.createdAt)
                  ? message
                  : item,
              )
            : [...current, message],
        );
    };
    return () => {
      window.clearInterval(modePoll);
      events.close();
    };
  }, [adminHeaders, conversationId, initialMessages, readOnly]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setSendError("");
    try {
      const { data } = await apiClient.post<{ message: RequestChatMessage }>(
        "/chat/admin/messages",
        { conversationId, text: value },
        { headers: adminHeaders },
      );
      setMessages((current) =>
        current.some((item) => item.id === data.message.id)
          ? current
          : [...current, data.message],
      );
      setText("");
      setMode("manager");
    } catch {
      setSendError("Не удалось отправить сообщение. Попробуйте ещё раз.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="mt-7 overflow-hidden rounded-2xl border border-line bg-page/50">
      <header className="flex items-center justify-between border-b border-line px-5 py-4">
        <div>
          <p className="text-xs font-semibold tracking-wider text-muted-ui-foreground uppercase">
            {readOnly ? "Транскрипция звонка" : "Общение по обращению"}
          </p>
          <p className="mt-1 text-sm text-muted-ui-foreground">
            {readOnly
              ? "Реплики сохранены с ролями участников разговора"
              : "Ответы приходят в реальном времени"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-supporting/30 px-3 py-1 text-xs font-semibold text-supporting-foreground">
            {agentStopped
              ? "Агент остановлен"
              : managerRequested
                ? "Запрошен менеджер"
                : mode === "manager"
                  ? "Менеджер отвечает"
                  : "AI-агент отвечает"}
          </span>
          {!agentStopped && (
            <button
              className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold"
              onClick={async () => {
                const nextMode = mode === "manager" ? "agent" : "manager";
                await apiClient.post(
                  "/chat/admin/mode",
                  { conversationId, mode: nextMode },
                  { headers: adminHeaders },
                );
                setMode(nextMode);
                setManagerRequested(false);
              }}
              type="button"
            >
              {mode === "manager" ? "Передать AI" : "Взять диалог"}
            </button>
          )}
        </div>
      </header>
      {agentStatus && mode === "agent" && (
        <p className="border-b border-line px-5 py-3 text-xs font-medium text-muted-ui-foreground">
          {agentStatus}…
        </p>
      )}
      <div className="max-h-96 space-y-3 overflow-y-auto p-5">
        {messages.map((message) => (
          <article
            className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${message.author === "manager" ? "ml-auto bg-brand text-brand-foreground" : "bg-brand-foreground"}`}
            key={message.id}
          >
            <p className="mb-1 text-xs font-semibold opacity-70">
              {message.author === "manager"
                ? "Менеджер"
                : message.author === "agent"
                  ? "AI-ассистент"
                  : "Гость"}
            </p>
            <EditableChatText
              text={message.text}
              editedAt={message.editedAt}
              canEdit={
                !readOnly &&
                message.author === "manager" &&
                !message.externalId &&
                !message.id.startsWith("initial-")
              }
              onSave={async (value, original) => {
                const { data } = await apiClient.patch<{
                  message: RequestChatMessage;
                }>(
                  `/chat/admin/messages/${message.id}`,
                  {
                    conversationId,
                    text: value,
                    expectedText: original.text,
                    expectedEditedAt: original.editedAt ?? null,
                  },
                  { headers: adminHeaders },
                );
                setMessages((current) =>
                  current.map((item) =>
                    item.id === data.message.id ? data.message : item,
                  ),
                );
              }}
            />
          </article>
        ))}
      </div>
      {sendError && (
        <p className="px-5 py-2 text-sm text-destructive" role="alert">
          {sendError}
        </p>
      )}
      {!readOnly && (
        <form className="flex gap-2 border-t border-line p-4" onSubmit={send}>
          <input
            aria-label="Ответ по обращению"
            className="min-w-0 flex-1 rounded-xl border border-line bg-brand-foreground px-4 py-3 text-sm outline-none focus:border-focus"
            onChange={(event) => setText(event.target.value)}
            placeholder={
              mode === "manager"
                ? "Ответ менеджера"
                : "Диалог отвечает AI — напишите, чтобы взять его"
            }
            value={text}
          />
          <button
            aria-label="Отправить ответ"
            disabled={sending || !text.trim()}
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand text-brand-foreground"
            type="submit"
          >
            <Send className="size-4" />
          </button>
        </form>
      )}
    </section>
  );
};
