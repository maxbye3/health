export const timeZone = 'Europe/London';

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const hourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone, hour: '2-digit', hourCycle: 'h23',
});

export function localDate(instant = new Date()) {
  const fields = Object.fromEntries(dateFormat.formatToParts(instant).map(({type, value}) => [type, value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

export function shiftDate(date, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid report date.');
  const instant = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(+instant) || instant.toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid report date.');
  }
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function londonMidnight(date) {
  const utc = new Date(`${date}T00:00:00Z`);
  utc.setUTCHours(-Number(hourFormat.format(utc)));
  return utc.toISOString();
}

export function dayRange(date) {
  const next = shiftDate(date, 1);
  return {next, startTime: londonMidnight(date), endTime: londonMidnight(next)};
}
