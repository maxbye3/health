import {timeZone} from './calendar.mjs';

const number = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 2});
const clock = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit', timeZone});
const day = new Intl.DateTimeFormat('en-GB', {weekday:'short', day:'numeric', month:'short', year:'numeric', timeZone});

export const dayLabel = date => day.format(new Date(`${date}T12:00:00Z`));
export const time = value => value ? clock.format(new Date(value)) : undefined;
const unit = (value, suffix = '') => value == null ? undefined : `${number.format(value)}${suffix && ` ${suffix}`}`;
const suffix = value => n => unit(n, value);
const title = value => value?.toLowerCase().replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
const duration = value => {
  if (value == null) return;
  const seconds = Math.round(value);
  const hour = Math.floor(seconds / 3600);
  const min = Math.floor(seconds / 60) % 60;
  const sec = seconds % 60;
  return [hour && `${hour}h`, min && `${min}m`, sec && `${sec}s`].filter(Boolean).join(' ') || '0m';
};
const minutes = value => value == null ? undefined : duration(value * 60);
const stats = (value, u) => value && [unit(value.avg, u), value.min != null && value.max != null
  ? `${number.format(value.min)}–${unit(value.max, u)}` : undefined].filter(Boolean).join(' · ');
const pairs = (source, format) => Object.entries(source ?? {}).map(([key, value]) => [title(key), format(value)]);
const values = (source, fields) => fields.map(([key, label, format = unit]) => [label, format(source?.[key])]);
const roll = (label, rows) => rows.map(row => [label, row]).filter(([, row]) => row);
const timestampAnd = (startAt, label) => [time(startAt), label].filter(Boolean).join(' · ');

function item(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text ?? '';
  return node;
}

function dataRows(entries) {
  const list = item('dl');
  for (const [label, value] of entries) {
    if (value == null || value === '') continue;
    const row = item('div');
    row.className = 'row';
    row.append(item('dt', label), item('dd', value));
    list.append(row);
  }
  return list;
}

function panel(name, entries, more = []) {
  const section = item('section');
  const list = dataRows(entries);
  const detailRows = dataRows(more);
  if (!list.childElementCount && !detailRows.childElementCount) return null;
  section.className = 'panel';
  section.append(item('h2', name));
  if (list.childElementCount) section.append(list);
  if (detailRows.childElementCount) {
    if (list.childElementCount) {
      const detail = item('details');
      detail.append(item('summary', 'More'), detailRows);
      section.append(detail);
    } else section.append(detailRows);
  }
  return section;
}

export function renderWorkouts(container, workouts = []) {
  container.replaceChildren(...workouts.map(workout => {
    const detail = item('details');
    const summary = item('summary');
    const start = item('time', time(workout.startAt));
    if (workout.startAt) start.dateTime = workout.startAt;
    summary.append(start, item('span', title(workout.type) ?? 'Workout'));
    detail.append(summary, dataRows([
      ...values(workout, [
        ['durationSec', 'Duration', duration], ['distanceKm', 'Distance', suffix('km')],
        ['elevationGainM', 'Elevation gain', suffix('m')],
        ['averageBpm', 'Average heart rate', suffix('bpm')], ['caloriesKcal', 'Calories', suffix('kcal')],
        ['activeDurationSec', 'Active duration', duration], ['steps', 'Steps'], ['activeZoneMinutes', 'Active Zone Minutes'],
        ['averageSpeedKmh', 'Average speed', suffix('km/h')],
        ['averagePaceSecKm', 'Average pace', value => value == null ? undefined : `${duration(value)}/km`],
        ['swimLengths', 'Swim lengths'], ['runVo2MaxMlKgMin', 'VO₂ max', suffix('mL/kg/min')],
        ['cadenceSpm', 'Cadence', suffix('steps/min')], ['strideLengthMm', 'Stride length', suffix('mm')],
        ['verticalOscillationMm', 'Vertical oscillation', suffix('mm')], ['verticalRatioPct', 'Vertical ratio', suffix('%')],
        ['groundContactMs', 'Ground contact', suffix('ms')],
      ]),
      ...pairs(workout.heartRateZoneMinutes, minutes),
    ]));
    return detail;
  }));
}

export function renderReport(container, data) {
  const {activity, heart, overnight, body, nutrition} = data;
  const panels = [
    panel('Activity', values(activity, [
      ['steps', 'Steps'], ['distanceKm', 'Distance', suffix('km')], ['floors', 'Floors'],
      ['totalCaloriesKcal', 'Calories burned', suffix('kcal')], ['activeZoneMinutes', 'Active Zone Minutes'],
    ]), [
      ...values(activity, [
        ['activeEnergyKcal', 'Active calories', suffix('kcal')], ['activeMinutes', 'Active time', minutes],
        ['sedentaryMinutes', 'Sedentary time', minutes], ['vo2MaxMlKgMin', 'VO₂ max', suffix('mL/kg/min')],
        ['cardioFitnessLevel', 'Cardio fitness', title], ['runningVo2MaxMlKgMin', 'Running VO₂ max', suffix('mL/kg/min')],
        ['elevationGainM', 'Elevation gain', suffix('m')], ['swimStrokes', 'Swim strokes'],
        ['averageSpeedKmh', 'Average speed', suffix('km/h')], ['cadenceSpm', 'Cadence', suffix('steps/min')],
        ['strideLengthMm', 'Stride length', suffix('mm')], ['verticalOscillationMm', 'Vertical oscillation', suffix('mm')],
      ]),
      ...pairs(activity?.activityLevelMinutes, minutes),
      ...pairs(activity?.heartRateZoneMinutes, minutes).map(([key, value]) => [`${key} zone`, value]),
      ...pairs(activity?.heartRateZoneCaloriesKcal, suffix('kcal')).map(([key, value]) => [`${key} zone calories`, value]),
    ]),
    panel('Heart', values(heart, [
      ['restingBpm', 'Resting', suffix('bpm')], ['averageBpm', 'Average', suffix('bpm')],
      ['minimumBpm', 'Minimum', suffix('bpm')], ['maximumBpm', 'Maximum', suffix('bpm')],
    ]), [
      ...pairs(heart?.zonesBpm, zone => [unit(zone.min), unit(zone.max, 'bpm')].filter(Boolean).join('–')),
      ...roll('ECG', (heart?.ecg ?? []).map(({startAt, classification, averageBpm}) =>
        [time(startAt), title(classification), unit(averageBpm, 'bpm')].filter(Boolean).join(' · '))),
      ...roll('Rhythm alert', (heart?.rhythmAlerts ?? []).map(({startAt}) => time(startAt))),
      ...roll('Heart rate alert', (heart?.rateAlerts ?? []).map(({startAt, type, valueBpm, thresholdBpm}) =>
        [time(startAt), title(type), unit(valueBpm, 'bpm'),
          thresholdBpm == null ? undefined : `threshold ${unit(thresholdBpm, 'bpm')}`].filter(Boolean).join(' · '))),
    ]),
    ...(data.sleep?.sessions ?? []).map(session => panel(session.nap ? 'Nap' : 'Sleep', [
      ['Asleep', minutes(session.asleepMin)],
      ['Session', [time(session.startAt), time(session.endAt)].filter(Boolean).join('–')],
      ...pairs(session.stageMinutes, minutes),
    ])),
    panel('Overnight', values(overnight, [
      ['hrvRmssdMs', 'HRV', suffix('ms')], ['respiratoryRateBrpm', 'Breathing rate', suffix('breaths/min')],
      ['spo2Pct', 'SpO₂', value => stats(value, '%')], ['skinTempDeltaC', 'Skin temperature change', suffix('°C')],
    ]), [
      ...values(overnight, [['deepHrvRmssdMs', 'Deep sleep HRV', suffix('ms')]]),
      ...pairs(overnight?.stageRespiratoryRateBrpm, suffix('breaths/min')),
    ]),
    panel('Body', values(body, [
      ['weightKg', 'Weight', suffix('kg')], ['bodyFatPct', 'Body fat', suffix('%')], ['heightCm', 'Height', suffix('cm')],
      ['bloodGlucoseMgDl', 'Average blood glucose', suffix('mg/dL')],
      ['coreTempC', 'Core temperature', value => stats(value, '°C')], ['skinTempC', 'Skin temperature', suffix('°C')],
    ])),
    panel('Nutrition', values(nutrition, [['energyKcal', 'Food', suffix('kcal')], ['waterMl', 'Water', suffix('mL')]]), [
      ...values(nutrition, [
        ['proteinG', 'Protein', suffix('g')], ['carbohydrateG', 'Carbohydrates', suffix('g')],
        ['fatG', 'Fat', suffix('g')], ['fiberG', 'Fibre', suffix('g')], ['sugarG', 'Sugar', suffix('g')],
        ['sodiumMg', 'Sodium', suffix('mg')],
      ]),
      ...pairs(nutrition?.otherNutrientsG, suffix('g')),
    ]),
    panel('Mindfulness', roll('Session', (data.mindfulness ?? []).map(session =>
      timestampAnd(session.startAt, duration(session.durationSec))))),
  ];
  const visible = panels.filter(Boolean);
  if (!visible.length) visible.push(item('p', 'No daily metrics recorded.'));
  container.replaceChildren(...visible);
}

const buckets = {
  overview: [
    ['Steps', row => unit(row.steps)], ['km', row => unit(row.distanceKm)],
    ['AZM', row => unit(row.activeZoneMinutes)], ['Heart · bpm', row => stats(row.heartBpm, '')],
  ],
  activity: [
    ['Steps', row => unit(row.steps)], ['km', row => unit(row.distanceKm)],
    ['Floors', row => unit(row.floors)], ['Active', row => minutes(row.activeMinutes)],
  ],
  energy: [
    ['Total · kcal', row => unit(row.caloriesKcal)], ['Active · kcal', row => unit(row.activeEnergyKcal)],
    ['AZM', row => unit(row.activeZoneMinutes)],
  ],
};

export function renderHours(container, hourly, selected) {
  if (!hourly?.length) {
    container.replaceChildren(item('p', 'No hourly data recorded.'));
    return;
  }
  const columns = buckets[selected];
  const table = item('table');
  table.setAttribute('aria-label', 'Hourly metrics');
  const header = table.createTHead().insertRow();
  for (const label of ['Time', ...columns.map(([label]) => label)]) {
    const cell = item('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  const clockCounts = new Map();
  for (const {startAt} of hourly) {
    const label = time(startAt);
    clockCounts.set(label, (clockCounts.get(label) ?? 0) + 1);
  }
  const timeWithZone = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'short',
  });
  for (const bucket of hourly) {
    const row = body.insertRow();
    const label = time(bucket.startAt);
    const heading = item('th', clockCounts.get(label) > 1 ? timeWithZone.format(new Date(bucket.startAt)) : label);
    heading.scope = 'row';
    row.append(heading, ...columns.map(([, format]) => item('td', format(bucket) ?? '—')));
  }
  container.replaceChildren(table);
}
