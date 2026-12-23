export function eventDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value).replace(" ", "T"));
}

export function startsTodayOrLater(value: unknown, now = new Date()): boolean {
  const start = eventDate(value);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return !Number.isNaN(+start) && start >= today;
}
