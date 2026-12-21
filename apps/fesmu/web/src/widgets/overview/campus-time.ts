// Khabarovsk uses UTC+10 throughout the year. Keep the campus clock independent
// of the visitor's time zone, including when their device switches to DST.
const khabarovskOffset = 10 * 60 * 60 * 1000;
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

// The greeting and the facade lighting have different morning and evening hours.
const periods = [
  { until: 5, greeting: "Доброй ночи", night: true },
  { until: 7, greeting: "Доброе утро", night: true },
  { until: 12, greeting: "Доброе утро", night: false },
  { until: 18, greeting: "Добрый день", night: false },
  { until: 20, greeting: "Добрый вечер", night: false },
  { until: 24, greeting: "Добрый вечер", night: true },
];

export function campusTime(now = Date.now()) {
  const local = new Date(now + khabarovskOffset);
  const hour = local.getUTCHours();
  const { until, greeting, night } = periods.find((period) => hour < period.until)!;
  const date = dateFormat.format(local);
  const nextChange = local.setUTCHours(until, 0, 0, 0) - khabarovskOffset;
  return { greeting, night, date, nextChange };
}
