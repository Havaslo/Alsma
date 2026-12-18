const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export const readAiGatewayResponseText = (payload: unknown): string | null => {
  const root = record(payload);
  if (!root) return null;
  if (typeof root.output_text === "string") return root.output_text;
  const output = Array.isArray(root.output) ? root.output : [];
  for (const item of output) {
    const entry = record(item);
    if (entry?.type !== "message") continue;
    const content = Array.isArray(entry.content) ? entry.content : [];
    for (const part of content) {
      const value = record(part);
      if (value?.type === "output_text" && typeof value.text === "string")
        return value.text;
    }
  }
  return null;
};
