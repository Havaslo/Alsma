import { useState } from "react";
import type { FormEvent, ReactNode } from "react";

import { Pencil } from "lucide-react";

type Props = {
  text: string;
  editedAt?: string;
  canEdit: boolean;
  children?: ReactNode;
  onSave: (
    text: string,
    original: { text: string; editedAt?: string },
  ) => Promise<void>;
};

export const EditableChatText = ({
  text,
  editedAt,
  canEdit,
  children,
  onSave,
}: Props) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [original, setOriginal] = useState({ text, editedAt });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || saving) return;
    if (draft.trim() === text) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(draft.trim(), original);
      setEditing(false);
    } catch {
      setError(
        "Не удалось сохранить. Проверьте соединение и обновите чат, если сообщение изменено на другом устройстве.",
      );
    } finally {
      setSaving(false);
    }
  };
  if (editing)
    return (
      <form className="space-y-2" onSubmit={save}>
        <textarea
          autoFocus
          aria-label="Изменить сообщение"
          className="min-h-20 w-full rounded-lg border border-line bg-page p-2 text-page-foreground"
          maxLength={2000}
          onChange={(event) => setDraft(event.target.value)}
          value={draft}
          disabled={saving}
        />
        {error && (
          <p className="text-xs" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-3 text-xs">
          <button
            className="font-semibold underline"
            disabled={saving || !draft.trim()}
            type="submit"
          >
            {saving ? "Сохраняем…" : "Сохранить"}
          </button>
          <button
            disabled={saving}
            onClick={() => setEditing(false)}
            type="button"
          >
            Отмена
          </button>
        </div>
      </form>
    );
  return (
    <>
      <p className="whitespace-pre-line">{children ?? text}</p>
      <div className="mt-1 flex items-center gap-3 text-xs opacity-70">
        {editedAt && (
          <span title={new Date(editedAt).toLocaleString("ru-RU")}>
            изменено
          </span>
        )}
        {canEdit && (
          <button
            aria-label="Редактировать сообщение"
            className="inline-flex items-center gap-1 rounded px-1 py-1 hover:underline"
            onClick={() => {
              setOriginal({ text, editedAt });
              setDraft(text);
              setError("");
              setEditing(true);
            }}
            type="button"
          >
            <Pencil className="size-3" />
            Изменить
          </button>
        )}
      </div>
    </>
  );
};
