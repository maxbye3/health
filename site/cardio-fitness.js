import {localDate, shiftDate} from './calendar.mjs';

const hasValue = value => Number.isFinite(value) && value > 0;

export function cardioDays(readings, end, length) {
  return Array.from({ length }, (_, index) => {
    const date = shiftDate(end, index - length + 1);
    let sum = 0, count = 0;
    for (let offset = 0; offset < 7; offset++) {
      const value = readings.get(shiftDate(date, -offset))?.resting;
      if (!hasValue(value)) continue;
      sum += value;
      count++;
    }
    const { resting, vo2 } = readings.get(date) || {};
    return {
      date, average: count ? sum / count : null,
      resting: hasValue(resting) ? resting : null, vo2: hasValue(vo2) ? vo2 : null,
    };
  });
}

export function createCardioChart() {
  const $ = id => document.getElementById('cardio-' + id);
  const range = $('range'), plots = $('plots'), status = $('status');
  const restingPlot = $('resting-plot'), vo2Plot = $('vo2-plot');
  const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  const fullDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const atNoon = date => new Date(date + 'T12:00:00');
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const left = 42, right = 16, top = 9, bottom = 118;
  let session, rows = [], selected = -1, width = 0, guides = [], pinned = false;

  function svg(parent, tag, attrs, value) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, data] of Object.entries(attrs)) node.setAttribute(name, data);
    if (value !== undefined) node.textContent = value;
    parent.append(node);
    return node;
  }

  function domain(key) {
    const values = rows.map(row => row[key]).filter(hasValue);
    if (!values.length) return null;
    const min = Math.min(...values), max = Math.max(...values);
    const rough = Math.max(1, (max - min) / 3);
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 5, 10].find(factor => factor * magnitude >= rough) * magnitude;
    const start = Math.max(0, Math.floor((min - step / 2) / step) * step);
    const end = Math.ceil((max + step / 2) / step) * step;
    const ticks = Array.from({ length: Math.round((end - start) / step) + 1 }, (_, i) => start + i * step);
    return { ticks, y: value => bottom - (value - start) / (end - start) * (bottom - top) };
  }

  const x = index => left + index / (rows.length - 1) * (width - left - right);

  function drawPanel(panel, key) {
    const withDates = key === 'vo2';
    panel.setAttribute('viewBox', `0 0 ${width} ${withDates ? 145 : 125}`);
    panel.replaceChildren();
    const scale = domain(key);
    for (const tick of scale?.ticks || []) {
      const y = scale.y(tick);
      svg(panel, 'line', { x1: left, x2: width - right, y1: y, y2: y, class: 'cardio-gridline' });
      svg(panel, 'text', { x: left - 7, y, 'text-anchor': 'end', 'dominant-baseline': 'middle' }, number.format(tick));
    }
    svg(panel, 'path', { d: `M${left} ${top}V${bottom}H${width - right}`, class: 'cardio-gridline' });
    if (scale && withDates) {
      rows.forEach((row, i) => {
        if (row.vo2 !== null) svg(panel, 'circle', { cx: x(i), cy: scale.y(row.vo2), r: 4, class: 'cardio-estimate' });
      });
    }
    if (scale && !withDates) {
      let path = '', connected = false;
      rows.forEach((row, i) => {
        if (row.average === null) {
          connected = false;
          return;
        }
        const y = scale.y(row.average);
        path += `${connected ? 'L' : 'M'}${x(i)} ${y}`;
        if (!connected && rows[i + 1]?.average == null) {
          svg(panel, 'circle', { cx: x(i), cy: y, r: 2, class: 'cardio-average-point' });
        }
        connected = true;
      });
      svg(panel, 'path', { d: path, class: 'cardio-average' });
    }
    if (withDates) {
      const ticks = Math.min(7, Math.max(2, Math.floor((width - left - right) / 68) + 1));
      for (let i = 0; i < ticks; i++) {
        const index = Math.round(i * (rows.length - 1) / (ticks - 1));
        const anchor = i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle';
        svg(panel, 'text', { x: x(index), y: 137, 'text-anchor': anchor }, shortDate.format(atNoon(rows[index].date)));
      }
    }
    const guide = svg(panel, 'line', { y1: top, y2: bottom, class: 'cardio-guide' });
    const marker = svg(panel, 'circle', { r: 4, class: `cardio-marker cardio-marker-${key}` });
    return { guide, marker, scale, key };
  }

  function highlight(index) {
    selected = index;
    const row = rows[index], reading = $('reading');
    for (const { guide, marker, scale, key } of guides) {
      guide.style.display = row ? '' : 'none';
      const value = row?.[key];
      marker.style.display = hasValue(value) ? '' : 'none';
      if (!row) continue;
      const coordinate = x(index);
      guide.setAttribute('x1', coordinate);
      guide.setAttribute('x2', coordinate);
      if (hasValue(value)) {
        marker.setAttribute('cx', coordinate);
        marker.setAttribute('cy', scale.y(value));
      }
    }
    if (!row) {
      reading.replaceChildren();
      return;
    }
    const values = [];
    if (row.resting !== null) values.push(`${number.format(row.resting)} bpm daily`);
    if (row.average !== null) values.push(`${number.format(row.average)} bpm 7-day avg`);
    if (row.vo2 !== null) values.push(`${number.format(row.vo2)} mL/kg/min VO₂ max`);
    const date = document.createElement('time');
    date.dateTime = row.date;
    date.textContent = fullDate.format(atNoon(row.date));
    reading.replaceChildren(date, ' · ', values.join(' · ') || 'No readings');
  }

  function draw() {
    if (!rows.length || plots.hidden) return;
    width = Math.round(plots.clientWidth);
    if (width <= left + right) return;
    guides = [drawPanel(restingPlot, 'average'), drawPanel(vo2Plot, 'vo2')];
    highlight(selected);
  }

  function pointAt(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rows.length || !rect.width) return -1;
    const position = (event.clientX - rect.left) * width / rect.width;
    const index = Math.round((position - left) / (width - left - right) * (rows.length - 1));
    return Math.min(rows.length - 1, Math.max(0, index));
  }

  for (const panel of [restingPlot, vo2Plot]) {
    panel.addEventListener('pointermove', event => {
      if (event.pointerType !== 'touch' && !pinned) {
        const index = pointAt(event);
        if (index !== selected) highlight(index);
      }
    });
    panel.addEventListener('pointerleave', () => { if (!pinned) highlight(-1); });
    panel.addEventListener('click', event => {
      const index = pointAt(event);
      pinned = !pinned || index !== selected;
      highlight(pinned ? index : -1);
    });
  }
  plots.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      pinned = false;
      highlight(-1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const index = selected < 0 ? rows.length - 1 : selected + (event.key === 'ArrowLeft' ? -1 : 1);
      highlight(Math.min(rows.length - 1, Math.max(0, index)));
    }
  });
  new ResizeObserver(() => { if (Math.round(plots.clientWidth) !== width) draw(); }).observe(plots);

  const latest = (state, key) => state.dates.find(date => hasValue(state.readings.get(date)?.[key]));
  const requiredDays = () => Number(range.value) + 6;

  function refresh(state) {
    const missing = state.dates.slice(0, requiredDays()).some(date => !state.readings.has(date));
    const selectedDate = rows[selected]?.date;
    status.textContent = state.error ? 'Could not load Fitbit data.' : missing ? 'Loading Fitbit data…' : '';
    status.hidden = !status.textContent;
    plots.hidden = missing;
    if (missing) return;

    rows = cardioDays(state.readings, state.dates[0], Number(range.value));
    selected = rows.findIndex(row => row.date === selectedDate);
    if (selected < 0) pinned = false;
    const resting = latest(state, 'resting'), vo2 = latest(state, 'vo2');
    const complete = state.readings.size === state.dates.length;
    $('resting-latest').textContent = resting
      ? `Latest daily reading · ${number.format(state.readings.get(resting).resting)} bpm`
      : complete ? 'No resting heart rate reading yet' : '';
    $('vo2-latest').textContent = vo2
      ? `Latest estimate · ${number.format(state.readings.get(vo2).vo2)} mL/kg/min · ${fullDate.format(atNoon(vo2))}`
      : '';
    const empty = $('vo2-empty');
    empty.textContent = !vo2 && complete ? 'No VO₂ max estimate yet'
      : !vo2 && !state.error ? 'Loading VO₂ max estimates…'
      : vo2 ? 'No VO₂ max estimates in this range' : '';
    empty.hidden = rows.some(row => row.vo2 !== null) || !empty.textContent;
    draw();
  }

  async function load(state) {
    if (state.loading) return;
    state.loading = true;
    state.error = false;
    refresh(state);
    try {
      while (state === session) {
        // Load the visible range and its lookback first, then search older days
        // only if a latest reading is still missing.
        const days = latest(state, 'resting') && latest(state, 'vo2') ? requiredDays() : state.dates.length;
        const pending = state.dates.slice(0, days).filter(date => !state.readings.has(date)).slice(0, 12);
        if (!pending.length) break;
        const values = await Promise.all(pending.map(state.read));
        if (state !== session) return;
        pending.forEach((date, i) => state.readings.set(date, values[i]));
        const visibleReady = plots.hidden && state.readings.size >= requiredDays();
        const foundReading = values.some(value => hasValue(value.resting) || hasValue(value.vo2));
        if (visibleReady || (!plots.hidden && (foundReading || state.readings.size === state.dates.length))) refresh(state);
      }
    } catch {
      if (state === session) {
        state.error = true;
        refresh(state);
      }
    } finally {
      state.loading = false;
    }
  }

  range.addEventListener('input', () => {
    $('range-days').value = `${range.value} days`;
    range.setAttribute('aria-valuetext', `${range.value} days`);
    if (!session) return;
    refresh(session);
    void load(session);
  });
  range.setAttribute('aria-valuetext', '90 days');

  return {
    connect(read) {
      session = null;
      highlight(-1);
      rows = [];
      guides = [];
      pinned = false;
      plots.hidden = true;
      status.hidden = true;
      status.textContent = '';
      $('resting-latest').textContent = '';
      $('vo2-latest').textContent = '';
      $('vo2-empty').textContent = '';
      restingPlot.replaceChildren();
      vo2Plot.replaceChildren();
      if (!read) return;
      const end = localDate();
      const dates = Array.from({ length: Number(range.max) + 6 }, (_, index) => shiftDate(end, -index));
      session = { read, dates, readings: new Map() };
      void load(session);
    },
  };
}
