/** Unique enough for an `Idempotency-Key`: one key per thing a person sends. */
export const newRequestKey = (): string => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
