export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const get = (type: string): string => {
    const hit = parts.find((p) => p.type === type);
    return hit ? hit.value : '';
  };
  return get('year') + '-' + get('month') + '-' + get('day');
}

export function defaultMinutes(kind: string): number {
  return kind === 'dryer' ? 30 : 35;
}
