const TIME_ZONE = 'America/Sao_Paulo';

const moneyFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** 35000 -> "R$ 350,00" (regular spaces, never NBSP, so it can be matched literally). */
export function formatMoney(cents: number): string {
  return moneyFormatter.format(cents / 100).replace(/\s/g, ' ');
}

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Date -> "dd/mm/aaaa hh:mm" in America/Sao_Paulo. */
export function formatDateTime(date: Date | string): string {
  const parts = Object.fromEntries(
    dateTimeFormatter.formatToParts(new Date(date)).map((p) => [p.type, p.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

export const fmt = { money: formatMoney, dateTime: formatDateTime };
