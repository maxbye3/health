import assert from 'node:assert/strict';
import test from 'node:test';
import {dayRange, localDate, shiftDate} from '../site/calendar.mjs';
import {fetchDay, fetchExercises, googleClient, healthErrorMessage, HealthError, healthScopes} from '../site/google-health.mjs';
import {buildSnapshot, buildWorkouts, canReplace} from '../site/snapshot.mjs';

test('London midnight spans spring and autumn clock changes', () => {
  for (const [date, hours] of [['2026-03-29', 23], ['2026-10-25', 25], ['2026-12-18', 24]]) {
    const {startTime, endTime} = dayRange(date);
    assert.equal((Date.parse(endTime) - Date.parse(startTime)) / 3600000, hours);
    assert.equal(localDate(new Date(startTime)), date);
  }
  assert.equal(shiftDate('2026-01-01', -1), '2025-12-31');
  assert.throws(() => shiftDate('2026-02-31', 1));
});

test('Google response pagination preserves measured zero and DST hours', async () => {
  const date = '2026-10-25';
  const payload = (url, body) => {
    const path = new URL(url).pathname;
    if (path.includes('/activity-level/')) {
      assert.ok(path.endsWith(':reconcile'));
      assert.match(new URL(url).searchParams.get('filter'), /activity_level.interval.start_time/);
      return {dataPoints: [{activityLevel: {
        activityLevelType: 'MODERATELY_ACTIVE',
        interval: {startTime: '2026-10-25T23:50:00Z', endTime: '2026-10-26T00:10:00Z'},
      }}]};
    }
    if (path.endsWith('/steps/dataPoints:rollUp')) {
      assert.equal(body.windowSize, '3600s');
      assert.equal(body.range.startTime, '2026-10-24T23:00:00.000Z');
      assert.equal(body.range.endTime, '2026-10-26T00:00:00.000Z');
      return body.pageToken ? {rollupDataPoints: [
        {startTime: '2026-10-25T01:00:00Z', steps: {countSum: '12'}},
      ]} : {nextPageToken: '2', rollupDataPoints: [
        {startTime: '2026-10-25T00:00:00Z', steps: {countSum: '0'}},
        {startTime: '2026-10-25T02:00:00Z'},
      ]};
    }
    assert.doesNotMatch(path, /\/exercise\//);
    if (path.endsWith('/sleep/dataPoints:reconcile')) {
      assert.match(new URL(url).searchParams.get('filter'), /sleep.interval.civil_end_time/);
      return {dataPoints: [{sleep: {summary: {minutesAsleep: '420', minutesToFallAsleep: '0', stagesSummary: [
        {type: 'LIGHT', minutes: '230'}, {type: 'DEEP', minutes: '90'}, {type: 'REM', minutes: '100'},
      ]}, stages: [{startTime: '2026-10-25T00:05:00Z'}]}}]};
    }
    if (path.endsWith('/electrocardiogram/dataPoints')) {
      assert.doesNotMatch(new URL(url).searchParams.get('filter'), / AND /);
      return {dataPoints: [{electrocardiogram: {
        interval: {startTime: '2026-10-25T10:00:00Z'}, resultClassification: 'SINUS_RHYTHM', waveformSamples: [1234],
      }}, {electrocardiogram: {interval: {startTime: '2026-10-27T10:00:00Z'}}}]};
    }
    return {};
  };
  const request = googleClient('test', async (url, options) =>
    Response.json(payload(url, options.body && JSON.parse(options.body))), 0);
  const snapshot = buildSnapshot(date, '2026-10-26T00:00:10.000Z',
    await fetchDay({date, request, scopes: healthScopes}));
  assert.deepEqual(snapshot.hourly.map(row => row.steps), [0, 12]);
  assert.equal(snapshot.sleep.sessions[0].stageMinutes.deep, 90);
  assert.equal(snapshot.sleep.sessions[0].fallAsleepMin, 0);
  assert.equal(snapshot.heart.ecg.length, 1);
  assert.deepEqual(snapshot.activity.activityLevelMinutes, {moderately_active: 10});
  assert.doesNotMatch(JSON.stringify(snapshot), /waveformSamples|exerciseEvents|"stages"|gps/);
});

test('workouts fetched for display keep their details and stay out of snapshots', async () => {
  const date = '2026-10-25';
  const interval = {startTime: '2026-10-25T12:40:00Z', endTime: '2026-10-25T15:00:00Z'};
  const exercises = await fetchExercises(async url => {
    const {pathname, searchParams} = new URL(url);
    assert.match(pathname, /\/exercise\/dataPoints:reconcile$/);
    assert.equal(searchParams.get('filter'),
      'exercise.interval.civil_start_time >= "2026-10-25" AND exercise.interval.civil_start_time < "2026-10-26"');
    return {dataPoints: [{exercise: {
      exerciseType: 'HIKING', interval, activeDuration: '8000s',
      metricsSummary: {distanceMillimeters: 3500000}, exerciseEvents: [{gps: [10, 20]}],
    }}]};
  }, date);
  assert.deepEqual(buildWorkouts(exercises), [{
    type: 'HIKING', startAt: interval.startTime, endAt: interval.endTime,
    durationSec: 8400, activeDurationSec: 8000, distanceKm: 3.5,
  }]);
  const snapshot = buildSnapshot(date, '2026-10-26T00:00:10.000Z', {
    output: new Map([['exercise', {records: exercises}]]), unavailable: [],
  });
  assert.equal(Object.hasOwn(snapshot, 'workouts'), false);
});

test('daily and standalone VO₂ max flow into the health report', async () => {
  const date = '2026-10-25';
  const result = await fetchDay({date, request: async url => {
    const {pathname, searchParams} = new URL(url);
    if (pathname.endsWith('/vo2-max/dataPoints:reconcile')) {
      assert.equal(searchParams.get('filter'),
        'vo2_max.sample_time.civil_time >= "2026-10-25" AND vo2_max.sample_time.civil_time < "2026-10-26"');
      return {dataPoints: [
        {vo2Max: {vo2Max: 46, sampleTime: {physicalTime: '2026-10-25T08:00:00Z'}}},
        {vo2Max: {vo2Max: 47, sampleTime: {physicalTime: '2026-10-25T09:00:00Z'}}},
        {vo2Max: {vo2Max: 0, sampleTime: {physicalTime: '2026-10-25T10:00:00Z'}}},
      ]};
    }
    if (pathname.endsWith('/run-vo2-max/dataPoints:dailyRollUp')) {
      return {rollupDataPoints: [{runVo2Max: {rateAvg: 44}}]};
    }
    return {};
  }});
  const received = '2026-10-26T00:00:10.000Z';
  const sampled = buildSnapshot(date, received, result);
  assert.equal(sampled.activity.vo2MaxMlKgMin, 47);
  assert.equal(sampled.activity.runningVo2MaxMlKgMin, 44);
  assert.doesNotMatch(JSON.stringify(sampled), /sampleTime|physicalTime/);

  result.output.set('daily-vo2-max', {records: [{vo2Max: 45}]});
  assert.equal(buildSnapshot(date, received, result).activity.vo2MaxMlKgMin, 45);
});

test('retries preserve newer or more complete reports', () => {
  const current = {fetchedAt: '2026-12-19T08:00:00.000Z', unavailable: ['speed']};
  assert.equal(canReplace(current, {fetchedAt: '2026-12-19T08:10:00.000Z'}), true);
  assert.equal(canReplace(current, {fetchedAt: '2026-12-19T08:10:00.000Z', unavailable: ['sleep']}), false);
  assert.equal(canReplace(current, {fetchedAt: '2026-12-19T07:00:00.000Z'}), false);
  const noSampleAccess = {fetchedAt: '2026-12-19T08:10:00.000Z', unavailable: ['vo2-max']};
  assert.equal(canReplace(current, noSampleAccess), true);
  assert.equal(canReplace({...current, activity: {vo2MaxMlKgMin: 45}}, noSampleAccess), false);
});

test('unexpected API failures stop the write, and optional access gaps stay explicit', async () => {
  const date = '2026-12-18';
  const request = async url => {
    if (url.includes('/steps/')) throw new Error('API failure');
    return {};
  };
  await assert.rejects(fetchDay({date, request}), /API failure/);
  const result = await fetchDay({date, request: async () => ({}), scopes: healthScopes.slice(0, 1)});
  assert.ok(result.output.has('steps'));
  assert.ok(result.unavailable.includes('sleep'));
});

test('a rejected metric leaves the rest usable and systemic API failures remain visible', async () => {
  const date = '2026-12-19';
  const request = googleClient('test', async url => {
    if (url.includes('/irregular-rhythm-notification/')) {
      return Response.json({error: {message: 'Do not expose upstream content.'}}, {status: 400});
    }
    return Response.json({});
  }, 0);
  const result = await fetchDay({date, request});
  assert.ok(result.output.has('steps'));
  assert.deepEqual(result.unavailable, ['irregular-rhythm-notification']);

  const disabled = async () => { throw new HealthError('Rejected', 403, 'SERVICE_DISABLED'); };
  await assert.rejects(fetchDay({date, request: disabled}),
    error => healthErrorMessage(error) === 'Google Health API is disabled for this client.');
  await assert.rejects(fetchDay({date, request, scopes: ['openid', 'email']}),
    error => healthErrorMessage(error) === 'Approve Google Health access when prompted.');
});
