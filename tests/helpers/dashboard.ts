/** The six dashboard numbers of a management page, as displayed (text). */
export function metricsOf(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/data-metric="([a-z]+)"[^>]*>([^<]*)</g)) out[m[1]!] = m[2]!;
  return out;
}
