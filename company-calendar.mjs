export const companyTimeZone = "Asia/Almaty";
const localMinute = new Intl.DateTimeFormat("sv-SE", { timeZone: companyTimeZone, dateStyle: "short", timeStyle: "short" });
const localOffset = new Intl.DateTimeFormat("en", { timeZone: companyTimeZone, timeZoneName: "longOffset" });
const localDay = new Intl.DateTimeFormat("sv-SE", { timeZone: companyTimeZone, year:"numeric", month:"2-digit", day:"2-digit" });

export const formatCompanyMinute = value => localMinute.format(new Date(value)).replace(" ", "T");

export function parseCompanyMinute(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const anchor = new Date(`${value}:00Z`);
  if (!Number.isFinite(+anchor)) return null;
  const offset = localOffset.formatToParts(anchor).find(part => part.type === "timeZoneName")?.value;
  const date = new Date(`${value}:00${offset === "GMT" ? "Z" : offset?.replace("GMT", "")}`);
  return Number.isFinite(+date) && formatCompanyMinute(date) === value ? date.toISOString() : null;
}

function calendarDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value === "9999-12-31" ||
      !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
    throw Object.assign(new Error("Укажите корректные даты периода."),{status:400});
  }
  return date;
}

// Find the local day boundary even when an offset change skipped midnight.
function startOfCompanyDay(date) {
  const day = date.toISOString().slice(0, 10);
  let low = +date - 86_400_000;
  let high = +date + 86_400_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDay.format(middle) < day) low = middle;
    else high = middle;
  }
  return new Date(high).toISOString();
}

export function companyDateRange(from,to) {
  if (from && to && from > to) {
    throw Object.assign(new Error("Начало периода должно быть раньше окончания."),{status:400});
  }
  const until = to ? calendarDate(to) : null;
  if (until) until.setUTCDate(until.getUTCDate() + 1);
  return {from:from ? startOfCompanyDay(calendarDate(from)) : "", until:until ? startOfCompanyDay(until) : ""};
}
