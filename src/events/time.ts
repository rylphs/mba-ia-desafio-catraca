/**
 * Event dates are typed in a `datetime-local` field and interpreted in America/Sao_Paulo.
 * Brazil has had no daylight saving time since 2019, so the offset is a fixed -03:00 (spec D2).
 * This is the single place to change if the rule ever changes.
 */
export const SAO_PAULO_OFFSET = '-03:00';
const OFFSET_MS = -3 * 60 * 60 * 1000;
const LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** `2026-12-05T21:00` → the instant 2026-12-06T00:00Z; null when malformed or not a real date/time. */
export function parseLocalDateTime(value: string): Date | null {
  const trimmed = value.trim();
  if (!LOCAL_RE.test(trimmed)) return null;
  const date = new Date(`${trimmed}:00${SAO_PAULO_OFFSET}`);
  if (Number.isNaN(date.getTime())) return null;
  // Round trip rejects values the Date constructor would roll over (e.g. 2026-02-30T10:00).
  return toLocalInputValue(date) === trimmed ? date : null;
}

/** Instant → `YYYY-MM-DDTHH:mm` in São Paulo time (value of a `datetime-local` input). */
export function toLocalInputValue(date: Date): string {
  return new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 16);
}

/** Instant → `2026-12-05T21:00:00-03:00` (used by the partner API). */
export function toIsoWithOffset(date: Date): string {
  return new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 19) + SAO_PAULO_OFFSET;
}
