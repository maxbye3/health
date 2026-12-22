import {dayRange} from './calendar.mjs';

const root = 'https://health.googleapis.com';
const scopePrefix = 'https://www.googleapis.com/auth/googlehealth.';
const scope = name => `${scopePrefix}${name}.readonly`;
const activity = scope('activity_and_fitness');
export {activity as activityScope};
const metrics = scope('health_metrics_and_measurements');
const sleep = scope('sleep');
const nutrition = scope('nutrition');
const ecg = scope('ecg');
const irn = scope('irn');
const mindfulness = scope('mindfulness');

export const healthScopes = [activity, metrics, sleep, nutrition, ecg, irn, mindfulness];

export class HealthError extends Error {
  constructor(message, status, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

export function healthErrorMessage(error) {
  if (!(error instanceof HealthError)) return 'Could not generate the report.';
  if (error.reason === 'ACCOUNT_NOT_LINKED') return 'Link your Fitbit account in Google Health.';
  if (error.reason === 'SERVICE_DISABLED') return 'Google Health API is disabled for this client.';
  if (error.reason === 'ACCOUNT_MISMATCH') return error.message;
  if (error.reason === 'NO_HEALTH_SCOPES') return 'Approve Google Health access when prompted.';
  if (!error.status) return error.message;
  return `${error.message} (${error.status}).`;
}

const sleepFor = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export function googleClient(token, fetchRequest = fetch, intervalMs = 220) {
  let nextRequest = 0;
  return async function request(url, body) {
    const path = new URL(url).pathname;
    const metric = path.match(/\/dataTypes\/([a-z0-9-]+)\//)?.[1];
    const target = metric ? `Google Health · ${metric.replaceAll('-', ' ')}` : 'Google Health';
    for (let attempt = 0; attempt < 3; attempt++) {
      const start = Math.max(Date.now(), nextRequest);
      nextRequest = start + intervalMs;
      await sleepFor(Math.max(0, start - Date.now()));

      let response;
      try {
        response = await fetchRequest(url, {
          headers: {Authorization: `Bearer ${token}`, ...(body && {'Content-Type': 'application/json'})},
          ...(body && {method: 'POST', body: JSON.stringify(body)}),
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        if (attempt === 2) throw new HealthError(`${target} did not respond.`, 0);
        await sleepFor(400 * (attempt + 1));
        continue;
      }
      const payload = await response.json().catch(() => null);
      if (response.ok && payload) return payload;

      if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
        const delaySeconds = Number(response.headers.get('Retry-After'));
        await sleepFor(delaySeconds > 0 ? Math.min(delaySeconds, 10) * 1000 : 750 * (attempt + 1));
        continue;
      }
      const reason = payload?.error?.details?.find(detail => detail.reason)?.reason;
      throw new HealthError(`${target} rejected the request`, response.status, reason);
    }
  };
}

export async function checkIdentity(request, ownerEmail) {
  const profile = await request('https://openidconnect.googleapis.com/v1/userinfo');
  if (!profile.email_verified || profile.email?.toLowerCase() !== ownerEmail.toLowerCase()) {
    throw new HealthError('Google Health account does not match the report owner.', 0, 'ACCOUNT_MISMATCH');
  }
  await request(`${root}/v4/users/me/identity`);
}

const rollups = [
  ['steps', activity, true],
  ['distance', activity, true],
  ['floors', activity, true],
  ['total-calories', activity, true],
  ['active-energy-burned', activity, true],
  ['active-minutes', activity, true],
  ['active-zone-minutes', activity, true],
  ['heart-rate', metrics, true],
  ['sedentary-period', activity],
  ['time-in-heart-rate-zone', activity],
  ['calories-in-heart-rate-zone', activity],
  ['altitude', activity],
  ['swim-lengths-data', activity],
  ['run-vo2-max', activity],
  ['speed', activity, false, 'v4beta'],
  ['step-cadence', activity, false, 'v4beta'],
  ['stride-length', activity, false, 'v4beta'],
  ['running-vertical-oscillation', activity, false, 'v4beta'],
  ['nutrition-log', nutrition],
  ['hydration-log', nutrition],
  ['weight', metrics],
  ['body-fat', metrics],
  ['core-body-temperature', metrics],
  ['blood-glucose', metrics],
];

const records = [
  ['activity-level', activity, 'interval.start_time'],
  ['daily-vo2-max', activity, 'date'],
  ['vo2-max', activity, 'sample_time.civil_time'],
  ['daily-heart-rate-variability', metrics, 'date'],
  ['daily-resting-heart-rate', metrics, 'date'],
  ['daily-oxygen-saturation', metrics, 'date'],
  ['daily-respiratory-rate', metrics, 'date'],
  ['daily-sleep-temperature-derivations', metrics, 'date'],
  ['daily-heart-rate-zones', metrics, 'date'],
  ['height', metrics, 'sample_time.civil_time'],
  ['sleep', sleep, 'interval.civil_end_time'],
  ['respiratory-rate-sleep-summary', metrics, 'sample_time.civil_time'],
  ['electrocardiogram', ecg, 'interval.start_time', 'v4', 'list'],
  ['irregular-rhythm-notification', irn, 'interval.civil_start_time', 'v4', 'list'],
  ['heart-rate-notification', metrics, 'interval.start_time', 'v4beta', 'list'],
  ['skin-temperature-sensors', metrics, 'sample_time.civil_time', 'v4beta', 'list'],
  ['mindfulness-session', mindfulness, 'interval.civil_start_time', 'v4beta'],
];

const camel = value => value.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase());
const endpoint = (version, type) => `${root}/${version}/users/me/dataTypes/${type}/dataPoints`;
const civil = date => {
  const [year, month, day] = date.split('-').map(Number);
  return {date: {year, month, day}, time: {hours: 0, minutes: 0, seconds: 0}};
};

async function collect(page, field) {
  const result = [];
  const seen = new Set();
  let cursor;
  do {
    const response = await page(cursor);
    if (response[field]) result.push(...response[field]);
    cursor = response.nextPageToken;
    if (cursor && seen.has(cursor)) throw new Error('Google Health repeated a page token.');
    seen.add(cursor);
  } while (cursor);
  return result;
}

async function fetchRollup(request, date, range, type, hourly, version) {
  const url = endpoint(version, type);
  const {next, startTime, endTime} = range;
  const daily = await collect(pageToken => request(`${url}:dailyRollUp`, {
    range: {start: civil(date), end: civil(next)}, windowSizeDays: 1, pageToken,
  }), 'rollupDataPoints');
  const hours = hourly ? await collect(pageToken => request(`${url}:rollUp`, {
    range: {startTime, endTime}, windowSize: '3600s', pageSize: 25, pageToken,
  }), 'rollupDataPoints') : [];
  return {type, daily: daily.find(row => row[camel(type)])?.[camel(type)], hours};
}

async function fetchRecords(request, date, range, type, field, version = 'v4', operation = 'reconcile') {
  const path = `${type.replaceAll('-', '_')}.${field}`;
  const physical = field === 'interval.start_time';
  const start = physical ? range.startTime : date;
  const end = physical ? range.endTime : range.next;
  const lowerBound = `${path} >= "${start}"`;
  const filter = type === 'electrocardiogram' ? lowerBound : `${lowerBound} AND ${path} < "${end}"`;
  const params = new URLSearchParams({filter});
  const url = endpoint(version, type) + (operation === 'reconcile' ? ':reconcile' : '');
  const rows = await collect(pageToken => {
    if (pageToken) params.set('pageToken', pageToken);
    return request(`${url}?${params}`);
  }, 'dataPoints');
  const points = rows.map(row => row[camel(type)]).filter(Boolean);
  return {
    type,
    records: type === 'electrocardiogram'
      ? points.filter(point => Date.parse(point.interval?.startTime) < Date.parse(end))
      : points,
  };
}

export async function fetchDay({request, date, scopes = healthScopes}) {
  const range = dayRange(date);
  const available = new Set(scopes);
  const tasks = [
    ...rollups.map(([type, permission, hourly, version = 'v4']) =>
      ({type, permission, version, run: () => fetchRollup(request, date, range, type, hourly, version)})),
    ...records.map(([type, permission, field, version, operation]) =>
      ({type, permission, version, run: () => fetchRecords(request, date, range, type, field, version, operation)})),
  ];
  const unavailable = [];
  const output = new Map();
  const rejected = [];
  const pending = tasks.values();
  let failure;
  async function worker() {
    for (const task of pending) {
      if (failure) return;
      if (!available.has(task.permission)) {
        unavailable.push(task.type);
        continue;
      }
      try {
        output.set(task.type, await task.run());
      } catch (error) {
        if (error instanceof HealthError && error.reason !== 'ACCOUNT_NOT_LINKED' &&
            error.reason !== 'SERVICE_DISABLED' &&
            (error.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || [400, 404].includes(error.status) ||
             (task.version === 'v4beta' && error.status === 403))) {
          unavailable.push(task.type);
          rejected.push(error);
        } else {
          failure ??= error;
        }
      }
    }
  }
  await Promise.all(Array.from({length: 5}, worker));
  if (failure) throw failure;
  if (!output.size) {
    throw rejected[0] ?? new HealthError('Grant Google Health access.', 0, 'NO_HEALTH_SCOPES');
  }
  return {output, unavailable: unavailable.sort()};
}

export async function fetchExercises(request, date) {
  const result = await fetchRecords(request, date, dayRange(date), 'exercise', 'interval.civil_start_time');
  return result.records;
}
