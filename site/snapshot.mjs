import {dayRange, timeZone} from './calendar.mjs';

const number = value => {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const scale = (value, factor) => {
  const parsed = number(value);
  if (parsed !== undefined) return Math.round(parsed * factor * 1000) / 1000;
};
const vo2Reading = value => {
  const parsed = number(value);
  if (parsed > 0 && parsed <= 100) return parsed;
};
const seconds = value => typeof value === 'string' ? number(value.replace(/s$/, '')) : undefined;
const minutes = value => scale(seconds(value), 1 / 60);
const duration = (start, end) => {
  const elapsed = Date.parse(end) - Date.parse(start);
  if (elapsed >= 0) return elapsed / 1000;
};
const total = values => {
  const numbers = values.map(number).filter(value => value !== undefined);
  if (numbers.length) return numbers.reduce((sum, value) => sum + value, 0);
};
const distinct = value => value?.toLowerCase();
const entries = (rows, key, value) => Object.fromEntries(
  (rows ?? []).flatMap(row => row[key] ? [[distinct(row[key]), value(row)]] : []),
);
const zoneMinutes = value => total([value?.sumInFatBurnHeartZone, value?.sumInCardioHeartZone, value?.sumInPeakHeartZone]);
const activeMinutes = value => total(value?.activeMinutesRollupByActivityLevel?.map(level => level.activeMinutesSum) ?? []);
const heart = value => ({
  avg: number(value?.beatsPerMinuteAvg), min: number(value?.beatsPerMinuteMin), max: number(value?.beatsPerMinuteMax),
});
const mean = values => {
  const numbers = values.map(number).filter(value => value !== undefined);
  if (numbers.length) return scale(total(numbers), 1 / numbers.length);
};

function compact(value) {
  if (Array.isArray(value)) {
    const result = value.map(compact).filter(item => item !== undefined);
    return result.length ? result : undefined;
  }
  if (value && typeof value === 'object') {
    const result = Object.fromEntries(Object.entries(value)
      .map(([key, item]) => [key, compact(item)]).filter(([, item]) => item !== undefined));
    return Object.keys(result).length ? result : undefined;
  }
  if (value !== null && value !== '') return value;
}

const hourlyFields = {
  steps: value => ({steps: number(value.countSum)}),
  distance: value => ({distanceKm: scale(value.millimetersSum, 1e-6)}),
  floors: value => ({floors: number(value.countSum)}),
  'total-calories': value => ({caloriesKcal: number(value.kcalSum)}),
  'active-energy-burned': value => ({activeEnergyKcal: number(value.kcalSum)}),
  'active-minutes': value => ({activeMinutes: activeMinutes(value)}),
  'active-zone-minutes': value => ({activeZoneMinutes: zoneMinutes(value)}),
  'heart-rate': value => ({heartBpm: heart(value)}),
};
const kebabToCamel = type => type.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

function hourRows(output, date) {
  const {startTime, endTime} = dayRange(date);
  const hours = new Map();
  for (const [type, convert] of Object.entries(hourlyFields)) {
    for (const row of output.get(type)?.hours ?? []) {
      const value = row[kebabToCamel(type)];
      const time = Date.parse(row.startTime);
      if (!value || !(time >= Date.parse(startTime) && time < Date.parse(endTime))) continue;
      const fields = compact(convert(value));
      if (!fields) continue;
      hours.set(time, {...hours.get(time), ...fields});
    }
  }
  return [...hours.entries()].sort(([a], [b]) => a - b)
    .map(([time, values]) => ({startAt: new Date(time).toISOString(), ...values}));
}

function activityLevelMinutes(records, date) {
  const range = dayRange(date);
  const totals = new Map();
  for (const record of records) {
    const label = distinct(record.activityLevelType);
    const start = Math.max(Date.parse(range.startTime), Date.parse(record.interval?.startTime));
    const end = Math.min(Date.parse(range.endTime), Date.parse(record.interval?.endTime));
    if (label && end > start) totals.set(label, (totals.get(label) ?? 0) + end - start);
  }
  return Object.fromEntries([...totals].map(([label, elapsed]) => [label, scale(elapsed, 1 / 60000)]));
}

function sleepSummary(record) {
  const startAt = record.interval?.startTime;
  const endAt = record.interval?.endTime;
  const summary = record.summary;
  const stageMinutes = entries(summary?.stagesSummary, 'type', stage => number(stage.minutes));
  if (!Object.keys(stageMinutes).length) {
    for (const stage of record.stages ?? []) {
      const elapsed = duration(stage.startTime, stage.endTime);
      const label = distinct(stage.type);
      if (elapsed === undefined || !label) continue;
      stageMinutes[label] = (stageMinutes[label] ?? 0) + elapsed / 60;
    }
  }
  return {
    startAt, endAt, main: record.metadata?.mainSleep, nap: record.metadata?.nap,
    asleepMin: number(summary?.minutesAsleep) ?? total(['light', 'deep', 'rem', 'asleep'].map(stage => stageMinutes[stage])),
    fallAsleepMin: number(summary?.minutesToFallAsleep),
    stageMinutes,
  };
}

function workout(record) {
  const startAt = record.interval?.startTime;
  const endAt = record.interval?.endTime;
  const summary = record.metricsSummary;
  const mobility = summary?.mobilityMetrics;
  return {
    type: record.exerciseType, startAt, endAt, durationSec: duration(startAt, endAt),
    activeDurationSec: seconds(record.activeDuration),
    distanceKm: scale(summary?.distanceMillimeters, 1e-6),
    elevationGainM: scale(summary?.elevationGainMillimeters, 0.001),
    averageBpm: number(summary?.averageHeartRateBeatsPerMinute),
    caloriesKcal: number(summary?.caloriesKcal),
    steps: number(summary?.steps), activeZoneMinutes: number(summary?.activeZoneMinutes),
    averageSpeedKmh: scale(summary?.averageSpeedMillimetersPerSecond, 0.0036),
    averagePaceSecKm: scale(summary?.averagePaceSecondsPerMeter, 1000),
    swimLengths: summary?.totalSwimLengths,
    runVo2MaxMlKgMin: summary?.runVo2Max,
    cadenceSpm: mobility?.avgCadenceStepsPerMinute,
    strideLengthMm: mobility?.avgStrideLengthMillimeters,
    verticalOscillationMm: mobility?.avgVerticalOscillationMillimeters,
    verticalRatioPct: mobility?.avgVerticalRatio,
    groundContactMs: scale(seconds(mobility?.avgGroundContactTimeDuration), 1000),
    heartRateZoneMinutes: Object.fromEntries(Object.entries(summary?.heartRateZoneDurations ?? {})
      .map(([name, value]) => [name.replace(/Time$/, ''), minutes(value)])),
  };
}

export function buildWorkouts(records) {
  return records.map(record => compact(workout(record))).filter(Boolean);
}

export function buildSnapshot(date, fetchedAt, {output, unavailable}) {
  const rollup = type => output.get(type)?.daily;
  const records = type => output.get(type)?.records ?? [];
  const first = type => records(type)[0];
  const dailyVo2 = records('daily-vo2-max').find(point => vo2Reading(point.vo2Max));
  const sampledVo2 = () => records('vo2-max')
    .filter(point => vo2Reading(point.vo2Max))
    .sort((a, b) => Date.parse(b.sampleTime?.physicalTime) - Date.parse(a.sampleTime?.physicalTime))[0]?.vo2Max;
  const food = rollup('nutrition-log');
  const nutrientGrams = entries(food?.nutrients, 'nutrient', item => number(item.quantity?.gramsSum));
  const spo2 = first('daily-oxygen-saturation');
  const hrv = first('daily-heart-rate-variability');
  const skin = first('daily-sleep-temperature-derivations');
  const dailyHeart = heart(rollup('heart-rate'));
  const core = rollup('core-body-temperature');
  const overnightBreathing = first('respiratory-rate-sleep-summary');
  const stageBreathing = suffix => overnightBreathing?.[`${suffix}SleepStats`]?.breathsPerMinute;
  return compact({
    schemaVersion: 1, date, timeZone, fetchedAt, unavailable,
    activity: {
      steps: number(rollup('steps')?.countSum),
      distanceKm: scale(rollup('distance')?.millimetersSum, 1e-6),
      floors: number(rollup('floors')?.countSum),
      totalCaloriesKcal: rollup('total-calories')?.kcalSum,
      activeEnergyKcal: rollup('active-energy-burned')?.kcalSum,
      activeZoneMinutes: zoneMinutes(rollup('active-zone-minutes')),
      activeMinutes: activeMinutes(rollup('active-minutes')),
      sedentaryMinutes: minutes(rollup('sedentary-period')?.durationSum),
      activityLevelMinutes: activityLevelMinutes(records('activity-level'), date),
      heartRateZoneMinutes: entries(rollup('time-in-heart-rate-zone')?.timeInHeartRateZones,
        'heartRateZone', zone => minutes(zone.duration)),
      heartRateZoneCaloriesKcal: entries(rollup('calories-in-heart-rate-zone')?.caloriesInHeartRateZones,
        'heartRateZone', zone => zone.kcal),
      elevationGainM: scale(rollup('altitude')?.gainMillimetersSum, 0.001),
      swimStrokes: number(rollup('swim-lengths-data')?.strokeCountSum),
      vo2MaxMlKgMin: vo2Reading(dailyVo2?.vo2Max ?? sampledVo2()),
      cardioFitnessLevel: first('daily-vo2-max')?.cardioFitnessLevel,
      runningVo2MaxMlKgMin: vo2Reading(rollup('run-vo2-max')?.rateAvg),
      averageSpeedKmh: scale(rollup('speed')?.millimetersPerSecondAvg, 0.0036),
      cadenceSpm: rollup('step-cadence')?.stepsPerMinuteAvg,
      strideLengthMm: rollup('stride-length')?.millimetersAvg,
      verticalOscillationMm: rollup('running-vertical-oscillation')?.millimetersAvg,
    },
    heart: {
      restingBpm: number(first('daily-resting-heart-rate')?.beatsPerMinute),
      averageBpm: dailyHeart.avg, minimumBpm: dailyHeart.min, maximumBpm: dailyHeart.max,
      zonesBpm: entries(first('daily-heart-rate-zones')?.heartRateZones, 'heartRateZoneType',
        zone => ({min: number(zone.minBeatsPerMinute), max: number(zone.maxBeatsPerMinute)})),
      ecg: records('electrocardiogram').map(point => ({
        startAt: point.interval?.startTime, classification: point.resultClassification,
        averageBpm: number(point.beatsPerMinuteAvg),
      })),
      rhythmAlerts: records('irregular-rhythm-notification').map(point => ({startAt: point.interval?.startTime})),
      rateAlerts: records('heart-rate-notification').map(point => ({
        startAt: point.interval?.startTime, type: point.notificationType,
        thresholdBpm: number(point.thresholdBeatsPerMinute), valueBpm: number(point.triggerValueBeatsPerMinute),
      })),
    },
    sleep: {sessions: records('sleep').map(sleepSummary)},
    overnight: {
      hrvRmssdMs: hrv?.averageHeartRateVariabilityMilliseconds,
      deepHrvRmssdMs: hrv?.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds,
      respiratoryRateBrpm: first('daily-respiratory-rate')?.breathsPerMinute ?? stageBreathing('full'),
      stageRespiratoryRateBrpm: {deep: stageBreathing('deep'), light: stageBreathing('light'), rem: stageBreathing('rem')},
      spo2Pct: {avg: spo2?.averagePercentage, min: spo2?.lowerBoundPercentage, max: spo2?.upperBoundPercentage},
      skinTempDeltaC: skin?.nightlyTemperatureCelsius != null && skin.baselineTemperatureCelsius != null
        ? scale(skin.nightlyTemperatureCelsius - skin.baselineTemperatureCelsius, 1) : undefined,
    },
    body: {
      weightKg: scale(rollup('weight')?.weightGramsAvg, 0.001),
      bodyFatPct: rollup('body-fat')?.bodyFatPercentageAvg,
      heightCm: scale(first('height')?.heightMillimeters, 0.1),
      bloodGlucoseMgDl: rollup('blood-glucose')?.bloodGlucoseMilligramsPerDeciliterAvg,
      coreTempC: {avg: core?.temperatureCelsiusAvg, min: core?.temperatureCelsiusMin, max: core?.temperatureCelsiusMax},
      skinTempC: mean(records('skin-temperature-sensors')
        .flatMap(point => point.sensorData ?? []).map(sensor => sensor.temperatureCelsius)),
    },
    nutrition: {
      energyKcal: food?.energy?.kcalSum,
      carbohydrateG: food?.totalCarbohydrate?.gramsSum ?? nutrientGrams.carbohydrates,
      fatG: food?.totalFat?.gramsSum,
      proteinG: nutrientGrams.protein, fiberG: nutrientGrams.dietary_fiber, sugarG: nutrientGrams.sugar,
      sodiumMg: scale(nutrientGrams.sodium, 1000),
      otherNutrientsG: Object.fromEntries(Object.entries(nutrientGrams)
        .filter(([key]) => !['carbohydrates', 'protein', 'dietary_fiber', 'sugar', 'sodium'].includes(key))),
      waterMl: rollup('hydration-log')?.amountConsumed?.millilitersSum,
    },
    mindfulness: records('mindfulness-session').map(point => ({
      startAt: point.interval?.startTime,
      durationSec: duration(point.interval?.startTime, point.interval?.endTime),
    })),
    hourly: hourRows(output, date),
  });
}

export function canReplace(current, next) {
  if (!current) return true;
  const priorGaps = new Set(current.unavailable ?? []);
  if (!vo2Reading(current.activity?.vo2MaxMlKgMin) || vo2Reading(next.activity?.vo2MaxMlKgMin)) {
    priorGaps.add('vo2-max');
  }
  return next.fetchedAt >= current.fetchedAt &&
    (next.unavailable ?? []).every(type => priorGaps.has(type));
}
