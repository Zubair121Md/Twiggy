const IST = "Asia/Kolkata";

export function now(): Date {
  const override = process.env.TWIGGY_NOW?.trim();
  if (override) {
    const parsed = new Date(override);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function istParts(date = now()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: parts.weekday ?? "",
  };
}

export function minutesNow(date = now()) {
  const { hour, minute } = istParts(date);
  return hour * 60 + minute;
}

export function withinOpenHours(openHours: string, date = now()) {
  if (process.env.TWIGGY_ENFORCE_HOURS === "0") return true;
  const [startRaw, endRaw] = openHours.split("-");
  if (!startRaw || !endRaw) return true;
  const start = toMinutes(startRaw);
  const end = toMinutes(endRaw);
  const current = minutesNow(date);
  if (end <= start) return current >= start || current < end;
  return current >= start && current < end;
}

function toMinutes(value: string) {
  const [h, m] = value.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function mealPeriod(date = now()) {
  const { hour } = istParts(date);
  if (hour < 11) return "breakfast";
  if (hour < 16) return "lunch";
  if (hour < 19) return "snack";
  return "dinner";
}
