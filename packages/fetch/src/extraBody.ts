/**
 * The body with a config's `extraBodyProperties` laid over it. Top-level
 * fields are replaced, except `chat_template_kwargs`, which is merged key by
 * key: a config that sets one kwarg must not drop the
 * `enable_thinking: false` a title, Edit or Tab request carries. Where both
 * name a kwarg, the config's wins.
 */
export function withExtraBody<T extends object>(
  body: T,
  extra: Record<string, unknown>,
): T {
  const merged: Record<string, unknown> = { ...body, ...extra };
  const own = (body as { chat_template_kwargs?: unknown }).chat_template_kwargs;
  const theirs = extra.chat_template_kwargs;
  if (isRecord(own) && isRecord(theirs)) {
    merged.chat_template_kwargs = { ...own, ...theirs };
  }
  return merged as T;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
