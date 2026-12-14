import { useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { apiClient } from "@/lib/api/api-client";
import { getApiErrorMessage } from "@/lib/api/api-error";
import { readGuestSession } from "@/lib/auth/session";
import { GUEST_PROFILE_QUERY_KEY } from "@/lib/auth/useGuestAuth";
import { ROUTES } from "@/route-constants";

type TravelLineAccount = {
  enabled: boolean;
  emailVerified: boolean;
  nativeAccountUrl?: string | null;
  loyalty: {
    status: "available" | "unavailable";
    cards: Array<{
      programId: string | null;
      cardNumber: string;
      source?: "pms" | "booking";
    }>;
    syncedAt: string | null;
  };
};
const headers = () => {
  const token = readGuestSession();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export const AccountTravelLineSection = ({
  mode,
  onVerifyEmail,
}: {
  mode: "bookings" | "loyalty";
  onVerifyEmail: () => Promise<void>;
}) => {
  const [number, setNumber] = useState("");
  const [showNativeAccount, setShowNativeAccount] = useState(false);
  const client = useQueryClient();
  const verify = useMutation({ mutationFn: onVerifyEmail });
  const account = useQuery({
    queryKey: ["travelline-account"],
    queryFn: async () =>
      (
        await apiClient.get<TravelLineAccount>("/travelline/account", {
          headers: headers(),
        })
      ).data,
    refetchInterval: 30_000,
    retry: 1,
  });
  const link = useMutation({
    mutationFn: async () =>
      apiClient.post(
        "/travelline/account/link",
        { bookingNumber: number.trim() },
        { headers: headers() },
      ),
    onSuccess: async () => {
      setNumber("");
      await Promise.all([
        client.invalidateQueries({ queryKey: GUEST_PROFILE_QUERY_KEY }),
        client.invalidateQueries({ queryKey: ["travelline-account"] }),
      ]);
    },
  });
  if (account.isPending)
    return (
      <p className="mt-6 text-sm" role="status">
        Проверяем TravelLine…
      </p>
    );
  if (account.isError)
    return (
      <div className="mt-6 rounded-2xl border border-line p-5" role="alert">
        <p>Не удалось проверить подключение TravelLine.</p>
        <button
          className="mt-3 underline"
          onClick={() => void account.refetch()}
          type="button"
        >
          Повторить
        </button>
      </div>
    );
  const data = account.data;
  if (mode === "loyalty")
    return (
      <section className="mt-8 rounded-3xl border border-line bg-panel p-6">
        <h2 className="font-heading text-3xl text-brand">
          Лояльность TravelLine
        </h2>
        {data.loyalty.status === "available" &&
        data.loyalty.cards.length > 0 ? (
          <>
            <ul className="mt-5 space-y-3">
              {data.loyalty.cards.map((card) => (
                <li
                  key={`${card.programId}:${card.cardNumber}`}
                  className="rounded-2xl bg-page p-4"
                >
                  {card.source === "booking"
                    ? "Карта, указанная при бронировании"
                    : "Карта TravelLine"}
                  : {card.cardNumber}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-muted-ui-foreground">
              Обновлено:{" "}
              {data.loyalty.syncedAt
                ? new Date(data.loyalty.syncedAt).toLocaleString("ru-RU")
                : "—"}
            </p>
          </>
        ) : (
          <p className="mt-4">
            Данные карты пока не получены. Свой уровень и скидку можно проверить
            в кабинете ниже.
          </p>
        )}
        <p className="mt-4 text-sm text-muted-ui-foreground">
          В отеле действует программа лояльности со скидками. Войдите в кабинет
          TravelLine, чтобы посмотреть свой уровень, скидку и бронирования.
          Используйте тот же способ входа, что при регистрации в программе
          лояльности.
        </p>
        {data.nativeAccountUrl ? (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <button
                type="button"
                className="rounded-full bg-brand px-5 py-3 font-semibold text-brand-foreground"
                onClick={() => setShowNativeAccount(true)}
                aria-expanded={showNativeAccount}
                aria-controls="travelline-guest-account"
              >
                {showNativeAccount
                  ? "Кабинет TravelLine открыт ниже"
                  : "Открыть кабинет здесь"}
              </button>
              <a
                href={data.nativeAccountUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-semibold text-brand underline"
              >
                Открыть в отдельной вкладке
              </a>
            </div>
            {showNativeAccount && (
              <div
                id="travelline-guest-account"
                className="mt-6 overflow-hidden rounded-2xl border border-line bg-white"
              >
                <p className="p-4 text-sm text-muted-ui-foreground">
                  Если вход не работает внутри страницы, откройте кабинет в
                  отдельной вкладке.
                </p>
                <iframe
                  title="Личный кабинет TravelLine: уровень, скидка и бронирования"
                  src={data.nativeAccountUrl}
                  className="h-[1050px] w-full border-0 sm:h-[900px]"
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              </div>
            )}
          </>
        ) : (
          <Link
            to={ROUTES.booking}
            className="mt-5 inline-block rounded-full bg-brand px-5 py-3 font-semibold text-brand-foreground"
          >
            Открыть TravelLine
          </Link>
        )}
      </section>
    );
  if (!data.enabled)
    return (
      <p className="mt-6 text-sm text-muted-ui-foreground">
        Для отображения брони TravelLine сообщите её номер администратору отеля.
        Также её можно открыть через письмо с подтверждением.
      </p>
    );
  if (!data.emailVerified)
    return (
      <div className="mt-6 rounded-2xl border border-line bg-panel p-5">
        <p>
          Для автоматической загрузки броней подтвердите почту заказчика:
          войдите заново по коду из письма. Почта должна совпадать с указанной
          при бронировании.
        </p>
        <button
          type="button"
          className="mt-4 rounded-full bg-brand px-5 py-3 text-brand-foreground"
          disabled={verify.isPending}
          onClick={() => verify.mutate()}
        >
          Подтвердить почту
        </button>
        {verify.isError && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            Не удалось перейти к подтверждению. Попробуйте ещё раз.
          </p>
        )}
      </div>
    );
  return (
    <div className="mt-6 rounded-2xl border border-line bg-panel p-5">
      <p className="text-sm">
        Брони TravelLine загружаются автоматически, если почта заказчика
        совпадает с подтверждённой почтой кабинета. Загрузка истории может
        занять время.
      </p>
      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          link.mutate();
        }}
      >
        <label className="grid flex-1 gap-2 text-sm">
          Бронь ещё не появилась? Укажите её номер
          <input
            required
            maxLength={100}
            pattern="[A-Za-z0-9_-]+"
            value={number}
            onChange={(event) => {
              setNumber(event.target.value);
              link.reset();
            }}
            className="rounded-xl border border-line bg-page p-3"
          />
        </label>
        <button
          disabled={link.isPending}
          type="submit"
          className="rounded-full bg-brand px-5 py-3 font-semibold text-brand-foreground disabled:opacity-50"
        >
          {link.isPending ? "Проверяем…" : "Найти мою бронь"}
        </button>
      </form>
      {link.isError && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {getApiErrorMessage(
            link.error,
            "Не удалось проверить бронь. Попробуйте позже.",
          )}
        </p>
      )}
      {link.isSuccess && (
        <p className="mt-3 text-sm" role="status">
          Бронь добавлена в кабинет.
        </p>
      )}
    </div>
  );
};
