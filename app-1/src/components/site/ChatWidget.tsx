import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

import { MessageCircle, Send, X } from "lucide-react";

import { EditableChatText } from "@/components/ui/EditableChatText";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { apiUrl } from "@/lib/api/api-base-url";
import { apiClient } from "@/lib/api/api-client";
import { cn } from "@/lib/cn";
import { LEGAL_DOCUMENT_VERSION, currentPageUrl } from "@/lib/legal/consent";
import { isRussianPhoneComplete } from "@/lib/phone-format";

export type ChatMessage = {
  type: "message";
  id: string;
  conversationId: string;
  author: "guest" | "agent" | "manager";
  text: string;
  createdAt: string;
  editedAt?: string;
  bookingUrl?: string;
};
type Identity = {
  requester: string;
  contact: string;
  legalConsentVersion: string;
};
const STORAGE_KEY = "alsma-chat-conversation";
const IDENTITY_KEY = "alsma-chat-identity";
const LAST_READ_KEY = "alsma-chat-last-read";
const chatLinkLabels: Record<string, string> = {
  "/about": "Подробнее об отеле",
  "/all-inclusive": "Подробнее о питании «Всё включено»",
  "/celebrations": "Подробнее о праздниках и мероприятиях",
  "/entertainment": "Подробнее о развлечениях",
  "/faq": "Частые вопросы",
  "/hardware-procedures": "Подробнее об аппаратных процедурах",
  "/offers": "Посмотреть акции",
  "/rooms": "Подробнее о номерах",
  "/spa": "Подробнее о SPA",
};
const getConversationId = () => {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored) return stored;
  const id = crypto.randomUUID();
  localStorage.setItem(STORAGE_KEY, id);
  return id;
};
const getIdentity = (): Identity | null => {
  const value = localStorage.getItem(IDENTITY_KEY);
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Identity;
    if (parsed.legalConsentVersion === LEGAL_DOCUMENT_VERSION) return parsed;
    localStorage.removeItem(IDENTITY_KEY);
    return null;
  } catch {
    return null;
  }
};

const renderChatText = (text: string) =>
  text
    .split(/(\*\*[^*]+\*\*)/gu)
    .map((part, index) =>
      /^\*\*[^*]+\*\*$/u.test(part) ? (
        <strong key={`${part}-${index}`}>{part.slice(2, -2)}</strong>
      ) : (
        part
      ),
    );

export const ChatWidget = () => {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [agentStatus, setAgentStatus] = useState("");
  const [chatMode, setChatMode] = useState<"agent" | "manager">("agent");
  const [text, setText] = useState("");
  const [identity, setIdentity] = useState<Identity | null>(() =>
    getIdentity(),
  );
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [hasPersonalDataConsent, setHasPersonalDataConsent] = useState(false);
  const [identityError, setIdentityError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const conversationId = useMemo(() => getConversationId(), []);
  const openRef = useRef(false);
  const audioContext = useRef<AudioContext | undefined>(undefined);
  const knownIds = useRef(new Set<string>());
  const messagesEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) messagesEnd.current?.scrollIntoView({ block: "end" });
  }, [messages, agentStatus, open]);
  const playNotificationSound = useCallback(() => {
    try {
      const context = audioContext.current ?? new AudioContext();
      audioContext.current = context;
      void context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, context.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(
        660,
        context.currentTime + 0.12,
      );
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.14, context.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.2);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.21);
    } catch {
      /* Audio is optional. */
    }
  }, []);
  const receive = useCallback(
    (
      incoming: ChatMessage | { type: "status"; status: string; label: string },
    ) => {
      if (incoming.type === "status") {
        setAgentStatus(incoming.status === "idle" ? "" : incoming.label);
        return;
      }
      if (!incoming.id) return;
      const isNew = !knownIds.current.has(incoming.id);
      knownIds.current.add(incoming.id);
      if (incoming.author !== "guest") setAgentStatus("");
      setMessages((current) =>
        current.some((item) => item.id === incoming.id)
          ? current.map((item) =>
              item.id === incoming.id &&
              (incoming.editedAt ?? incoming.createdAt) >=
                (item.editedAt ?? item.createdAt)
                ? incoming
                : item,
            )
          : [...current, incoming].sort((a, b) =>
              a.createdAt.localeCompare(b.createdAt),
            ),
      );
      if (isNew && incoming.author === "manager" && !openRef.current) {
        setUnread((current) => current + 1);
        playNotificationSound();
      }
    },
    [playNotificationSound],
  );
  useEffect(() => {
    let ready = false;
    const load = async () => {
      const [{ data }, { data: modeData }] = await Promise.all([
        apiClient.get<{ items: ChatMessage[] }>("/chat/messages", {
          params: { conversationId },
        }),
        apiClient.get<{ mode: "agent" | "manager" }>("/chat/mode", {
          params: { conversationId },
        }),
      ]);
      setChatMode(modeData.mode);
      if (!ready) {
        data.items.forEach((item) => knownIds.current.add(item.id));
        setMessages(data.items);
        const managerMessages = data.items.filter(
          (item) => item.author === "manager",
        );
        const lastRead = localStorage.getItem(
          `${LAST_READ_KEY}-${conversationId}`,
        );
        if (managerMessages.length && managerMessages.at(-1)?.id !== lastRead)
          setUnread(managerMessages.length);
        ready = true;
      } else data.items.forEach(receive);
    };
    void load().catch(() => undefined);
    const poll = window.setInterval(
      () => void load().catch(() => undefined),
      2_000,
    );
    const events = new EventSource(
      apiUrl(
        `/api/chat/stream?conversationId=${encodeURIComponent(conversationId)}`,
      ),
    );
    events.onmessage = (event) =>
      receive(
        JSON.parse(event.data) as
          ChatMessage | { type: "status"; status: string; label: string },
      );
    return () => {
      window.clearInterval(poll);
      events.close();
    };
  }, [conversationId, receive]);
  const openChat = () => {
    openRef.current = true;
    setOpen(true);
    setUnread(0);
    const lastManager = [...messages]
      .reverse()
      .find((message) => message.author === "manager");
    if (lastManager)
      localStorage.setItem(
        `${LAST_READ_KEY}-${conversationId}`,
        lastManager.id,
      );
    try {
      audioContext.current = audioContext.current ?? new AudioContext();
      void audioContext.current.resume();
    } catch {
      /* Audio is optional. */
    }
  };
  const closeChat = () => {
    openRef.current = false;
    setOpen(false);
  };
  const saveIdentity = (event: FormEvent) => {
    event.preventDefault();
    const next = {
      requester: name.trim(),
      contact: phone.trim(),
      legalConsentVersion: LEGAL_DOCUMENT_VERSION,
    };
    if (next.requester.length < 2) {
      setIdentityError("Укажите имя — не менее двух символов.");
      return;
    }
    if (!isRussianPhoneComplete(next.contact)) {
      setIdentityError("Введите полный номер телефона в формате +7.");
      return;
    }
    if (!hasPersonalDataConsent) {
      setIdentityError(
        "Дайте отдельное согласие на обработку персональных данных.",
      );
      return;
    }
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(next));
    setIdentity(next);
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || !identity) return;
    setText("");
    setAgentStatus(chatMode === "agent" ? "Ожидаю ответ агента" : "");
    const temporaryId = `sending-${Date.now()}`;
    const temporaryMessage: ChatMessage = {
      type: "message",
      id: temporaryId,
      conversationId,
      author: "guest",
      text: value,
      createdAt: new Date().toISOString(),
    };
    setMessages((current) => [...current, temporaryMessage]);
    try {
      const { data } = await apiClient.post<{ message: ChatMessage }>(
        "/chat/messages",
        {
          conversationId,
          contact: identity.contact,
          legalAcceptance: {
            accepted: true,
            pageUrl: currentPageUrl(),
          },
          requester: identity.requester,
          text: value,
        },
      );
      knownIds.current.add(data.message.id);
      setMessages((current) => [
        ...current.filter(
          (message) =>
            message.id !== temporaryId && message.id !== data.message.id,
        ),
        data.message,
      ]);
    } catch {
      setAgentStatus("");
      setMessages((current) =>
        current.filter((message) => message.id !== temporaryId),
      );
      setText(value);
    }
  };
  return (
    <div className="fixed right-4 bottom-4 z-40 sm:right-6 sm:bottom-6">
      {open && (
        <section className="mb-3 flex h-[min(35rem,calc(100vh-7rem))] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-line bg-brand-foreground shadow-2xl">
          <header className="flex items-center justify-between bg-brand px-5 py-4 text-brand-foreground">
            <div>
              <strong className="block">Помощь АЛСМА</strong>
              <span className="text-xs text-brand-foreground/70">
                {chatMode === "manager"
                  ? "Сейчас отвечает менеджер"
                  : "Сейчас отвечает AI-помощник АЛСМА"}
              </span>
            </div>
            <button aria-label="Закрыть чат" onClick={closeChat} type="button">
              <X className="size-5" />
            </button>
          </header>
          {!identity ? (
            <form
              className="flex flex-1 flex-col justify-center gap-3 bg-brand-foreground p-5"
              onSubmit={saveIdentity}
            >
              <p className="text-sm text-muted-ui-foreground">
                Чтобы начать диалог, оставьте имя и телефон.
              </p>
              <input
                className="field-control"
                onChange={(event) => setName(event.target.value)}
                placeholder="Ваше имя"
                value={name}
              />
              <PhoneInput
                aria-label="Телефон"
                aria-invalid={Boolean(identityError)}
                className="field-control"
                onChange={(event) => {
                  setPhone(event.target.value);
                  setIdentityError("");
                }}
                value={phone}
              />
              <label className="flex items-start gap-2 text-xs leading-5 text-muted-ui-foreground">
                <input
                  checked={hasPersonalDataConsent}
                  className="mt-1 size-4 shrink-0 accent-brand"
                  onChange={(event) => {
                    setHasPersonalDataConsent(event.target.checked);
                    setIdentityError("");
                  }}
                  type="checkbox"
                />
                <span>
                  Даю отдельное согласие на обработку данных.{" "}
                  <a
                    className="font-semibold text-brand underline"
                    href="/consent"
                  >
                    Текст согласия
                  </a>{" "}
                  ·{" "}
                  <a
                    className="font-semibold text-brand underline"
                    href="/privacy"
                  >
                    Политика обработки персональных данных
                  </a>
                  .
                </span>
              </label>
              {identityError && (
                <p className="text-sm text-destructive" role="alert">
                  {identityError}
                </p>
              )}
              <button
                className="rounded-xl bg-brand px-4 py-3 font-semibold text-brand-foreground"
                type="submit"
              >
                Начать чат
              </button>
            </form>
          ) : (
            <>
              <div className="flex-1 space-y-3 overflow-y-auto bg-brand-foreground p-4">
                {messages.map((message) => (
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl px-4 py-3 text-sm",
                      message.author === "guest"
                        ? "ml-auto bg-brand text-brand-foreground"
                        : "bg-page text-page-foreground",
                    )}
                    key={message.id}
                  >
                    {message.author !== "guest" && (
                      <p className="mb-1 text-xs font-semibold opacity-60">
                        {message.author === "agent"
                          ? "AI-помощник АЛСМА"
                          : "Менеджер"}
                      </p>
                    )}
                    <EditableChatText
                      text={message.text}
                      editedAt={message.editedAt}
                      canEdit={
                        message.author === "guest" &&
                        !message.id.startsWith("sending-")
                      }
                      onSave={async (value, original) => {
                        const { data } = await apiClient.patch<{
                          message: ChatMessage;
                        }>(`/chat/messages/${message.id}`, {
                          conversationId,
                          text: value,
                          expectedText: original.text,
                          expectedEditedAt: original.editedAt ?? null,
                        });
                        receive(data.message);
                      }}
                    >
                      {renderChatText(message.text)}
                    </EditableChatText>
                    {message.bookingUrl && (
                      <a
                        className="mt-3 inline-flex rounded-xl bg-brand px-3 py-2 text-xs font-semibold text-brand-foreground no-underline"
                        href={message.bookingUrl}
                      >
                        {chatLinkLabels[message.bookingUrl] ??
                          "Открыть бронирование"}
                      </a>
                    )}
                  </div>
                ))}
                {agentStatus && chatMode === "agent" && (
                  <div
                    aria-label={agentStatus}

                    className="flex w-fit items-center gap-2 rounded-2xl bg-page px-4 py-3 text-sm text-muted-ui-foreground"
                    role="status"
                  >
                    <span>{agentStatus}</span>
                    <span className="inline-flex gap-1" aria-hidden="true">
                      <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.3s]" />
                      <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.15s]" />
                      <span className="size-1.5 animate-bounce rounded-full bg-current" />
                    </span>
                  </div>
                )}
                <div ref={messagesEnd} />
              </div>
              <form
                className="flex gap-2 border-t border-line bg-brand-foreground p-3"
                onSubmit={send}
              >
                <textarea
                  aria-label="Сообщение"
                  className="min-h-10 min-w-0 flex-1 resize-none rounded-xl border border-line bg-page px-3 py-2 text-sm outline-none focus:border-focus"
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder={
                    chatMode === "manager"
                      ? "Сообщение менеджеру"
                      : "Ваш вопрос"
                  }
                  rows={1}
                  value={text}
                />
                <button
                  aria-label="Отправить"
                  className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand text-brand-foreground"
                  type="submit"
                >
                  <Send className="size-4" />
                </button>
              </form>
            </>
          )}
        </section>
      )}
      {!open && (
        <button
          aria-label="Открыть чат"
          className="relative ml-auto grid size-14 place-items-center rounded-full bg-brand text-brand-foreground shadow-xl"
          onClick={openChat}
          type="button"
        >
          <MessageCircle className="size-6" />
          {unread > 0 && (
            <span
              aria-label={`${unread} новых сообщений`}
              className="absolute top-0 right-0 size-3.5 rounded-full border-2 border-page bg-destructive"
            />
          )}
        </button>
      )}
    </div>
  );
};
