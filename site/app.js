import {firebaseConfig, googleHealthClientId, ownerEmail} from './config.js';
import {createCardioChart} from './cardio-fitness.js';
import {localDate, shiftDate} from './calendar.mjs';
import {activityScope, checkIdentity, fetchDay, fetchExercises, googleClient,
  healthErrorMessage, HealthError, healthScopes} from './google-health.mjs';
import {buildSnapshot, buildWorkouts, canReplace} from './snapshot.mjs';
import {dayLabel, renderHours, renderReport, renderWorkouts} from './report.js';

const byId = id => document.getElementById(id);
const accountStatus = byId('account-status');

start().catch(() => { accountStatus.textContent = 'Could not connect to Firebase.'; });

async function start() {
  const sdk = 'https://www.gstatic.com/firebasejs/11.10.0';
  const [{initializeApp}, authSdk, dbSdk] = await Promise.all([
    import(`${sdk}/firebase-app.js`), import(`${sdk}/firebase-auth.js`), import(`${sdk}/firebase-firestore.js`),
  ]);
  const {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut} = authSdk;
  const {getFirestore, doc, getDocFromServer, runTransaction} = dbSdk;
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const dashboard = byId('dashboard');
  const dateInput = byId('date');
  const report = byId('report');
  const hours = byId('hours');
  const cardioChart = createCardioChart();
  const dayView = byId('day-view');
  const cardio = byId('cardio-fitness');
  const viewButtons = ['daily', 'hourly', 'cardio'].map(byId);
  const status = byId('status');
  const generate = byId('generate');
  const activities = byId('activities');
  const activityList = byId('activity-list');
  const activityStatus = byId('activities-status');
  const loadActivities = byId('load-activities');
  const googleSdk = googleHealthClientId ? loadGoogleIdentity() : null;
  // Observe the load error even if the owner never presses the button.
  googleSdk?.catch(() => {});

  let owner;
  let reportDate;
  let snapshot;
  let workouts;
  let selectionId = 0;
  let busy = false;
  let selectedView = 'daily';
  let cardioLoaded = false;

  function drawActivities() {
    const rows = workouts ?? snapshot?.workouts;
    activities.hidden = !owner || (!!snapshot && selectedView !== 'daily') || (!rows?.length && !googleSdk);
    loadActivities.hidden = !googleSdk || workouts !== undefined || !!rows?.length;
    renderWorkouts(activityList, rows);
  }

  function draw() {
    report.replaceChildren();
    byId('hourly-table').replaceChildren();
    dayView.hidden = selectedView === 'cardio';
    cardio.hidden = selectedView !== 'cardio' || !owner;
    byId('hourly').disabled = !snapshot && selectedView !== 'hourly';
    report.hidden = !snapshot || selectedView !== 'daily';
    hours.hidden = !snapshot || selectedView !== 'hourly';
    drawActivities();
    if (!snapshot) return;
    if (selectedView === 'daily') renderReport(report, snapshot);
    if (selectedView === 'hourly') renderHours(byId('hourly-table'), snapshot.hourly, byId('hourly-metric').value);
  }

  function controls() {
    dateInput.max = localDate();
    dateInput.disabled = byId('previous').disabled = busy;
    byId('next').disabled = busy || reportDate >= dateInput.max;
    generate.hidden = !googleSdk;
    generate.disabled = loadActivities.disabled = busy;
  }

  const refFor = (uid, date) => doc(db, 'privateHealth', uid, 'healthDays', date);

  async function read(date) {
    if (!owner) return;
    try {
      shiftDate(date, 0);
      if (date > localDate()) return;
    } catch {
      dateInput.value = reportDate;
      return;
    }
    const selection = ++selectionId;
    reportDate = date;
    dateInput.value = date;
    byId('report-date').textContent = dayLabel(date);
    controls();
    snapshot = workouts = undefined;
    activityStatus.textContent = '';
    draw();
    status.textContent = 'Loading…';
    try {
      const result = await getDocFromServer(refFor(owner.uid, date));
      if (selection !== selectionId) return;
      snapshot = result.data();
      status.textContent = snapshot?.unavailable?.length ? 'Some metrics are unavailable.'
        : snapshot ? '' : googleSdk ? 'No saved report.' : 'Google Health setup pending.';
      draw();
    } catch (error) {
      if (selection === selectionId) status.textContent = error.code === 'permission-denied'
        ? 'Health storage setup pending.' : 'Could not load this report.';
    }
  }

  byId('sign-in').addEventListener('click', async () => {
    byId('sign-in').disabled = true;
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({prompt: 'select_account', login_hint: ownerEmail});
      await signInWithPopup(auth, provider);
    } catch {
      accountStatus.textContent = 'Could not sign in.';
    } finally {
      byId('sign-in').disabled = false;
    }
  });
  byId('sign-out').addEventListener('click', async () => {
    try {
      await signOut(auth);
    } catch {
      if (owner) status.textContent = 'Could not sign out.';
    }
  });
  onAuthStateChanged(auth, user => {
    ++selectionId;
    owner = snapshot = workouts = undefined;
    cardioChart.connect(null);
    cardioLoaded = false;
    selectView('daily');
    activityStatus.textContent = '';
    busy = false;
    dashboard.hidden = true;
    byId('account').hidden = false;
    byId('sign-out').hidden = !user;
    byId('sign-in').hidden = !!user;
    draw();
    accountStatus.textContent = '';
    if (!user) return;
    if (!user.emailVerified || user.email?.toLowerCase() !== ownerEmail) {
      accountStatus.textContent = 'Owner account required.';
      return;
    }
    owner = user;
    byId('account').hidden = true;
    dashboard.hidden = false;
    void read(shiftDate(localDate(), -1));
  });

  byId('previous').addEventListener('click', () => read(shiftDate(reportDate, -1)));
  byId('next').addEventListener('click', () => read(shiftDate(reportDate, 1)));
  dateInput.addEventListener('change', () => read(dateInput.value));
  function selectView(view) {
    selectedView = view;
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.id === view));
    draw();
    if (view !== 'cardio' || !owner || cardioLoaded) return;
    const {uid} = owner;
    cardioLoaded = true;
    cardioChart.connect(async date => {
      const result = await getDocFromServer(refFor(uid, date));
      if (result.metadata.hasPendingWrites) throw new Error('Health report is awaiting confirmation.');
      const day = result.data();
      return {resting: day?.heart?.restingBpm, vo2: day?.activity?.vo2MaxMlKgMin};
    });
  }

  for (const button of viewButtons) button.addEventListener('click', () => selectView(button.id));
  byId('hourly-metric').addEventListener('change', draw);

  async function showActivities(date, selection, getRequest) {
    activityStatus.textContent = 'Loading…';
    try {
      const request = await getRequest();
      if (selection !== selectionId) return;
      const next = request ? buildWorkouts(await fetchExercises(request, date)) : undefined;
      if (selection !== selectionId) return;
      if (next) workouts = next;
      activityStatus.textContent = next?.length === 0 ? 'No activities recorded.' : '';
      drawActivities();
    } catch (error) {
      if (selection === selectionId) activityStatus.textContent = error instanceof HealthError
        ? healthErrorMessage(error) : 'Could not load activities.';
    }
  }

  loadActivities.addEventListener('click', async () => {
    if (!owner || busy) return;
    const user = owner;
    const selection = selectionId;
    busy = true;
    controls();
    try {
      await showActivities(reportDate, selection, async () => {
        const token = await requestHealthAccess(googleSdk, user.email, [activityScope]);
        if (!token || selection !== selectionId) return;
        const request = googleClient(token.access_token);
        await checkIdentity(request, user.email);
        return request;
      });
    } finally {
      if (selection === selectionId) {
        busy = false;
        controls();
      }
    }
  });

  generate.addEventListener('click', async () => {
    if (!owner || busy) return;
    const user = owner;
    const date = reportDate;
    const selection = ++selectionId;
    busy = true;
    controls();
    status.textContent = 'Connecting to Google Health…';
    let saving = false;
    try {
      const token = await requestHealthAccess(googleSdk, user.email);
      if (!token || selection !== selectionId) {
        if (selection === selectionId) status.textContent = '';
        return;
      }
      const fetchedAt = new Date().toISOString();
      const request = googleClient(token.access_token);
      await checkIdentity(request, user.email);
      if (selection !== selectionId) return;
      status.textContent = 'Generating…';
      const scopes = token.scope?.split(/\s+/);
      const result = await fetchDay({request, date, scopes});
      if (selection !== selectionId) return;
      const next = buildSnapshot(date, fetchedAt, result);
      const ref = refFor(user.uid, date);
      saving = true;
      const saved = await runTransaction(db, async transaction => {
        if (selection !== selectionId) return null;
        const current = (await transaction.get(ref)).data();
        if (selection !== selectionId) return null;
        if (!canReplace(current, next)) return {report: current, replaced: false};
        transaction.set(ref, next);
        return {report: next, replaced: true};
      });
      if (!saved || selection !== selectionId) return;
      snapshot = saved.report;
      if (saved.replaced && cardioLoaded) {
        cardioChart.connect(null);
        cardioLoaded = false;
        if (selectedView === 'cardio') selectView('cardio');
      }
      status.textContent = !saved.replaced ? 'Existing report kept.'
        : next.unavailable?.length ? 'Saved. Some metrics are unavailable.' : 'Saved.';
      draw();
      if (!scopes || scopes.includes(activityScope)) await showActivities(date, selection, () => request);
    } catch (error) {
      if (selection === selectionId) {
        status.textContent = error.code === 'permission-denied' ? 'Firebase denied access to save this report.'
          : saving ? 'Could not save the report to Firebase.' : healthErrorMessage(error);
      }
    } finally {
      if (selection === selectionId) {
        busy = false;
        controls();
      }
    }
  });
}

function loadGoogleIdentity() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => window.google?.accounts?.oauth2
      ? resolve(window.google.accounts.oauth2) : reject(new HealthError('Google sign-in unavailable.', 0));
    script.onerror = () => reject(new HealthError('Google sign-in unavailable.', 0));
    document.head.append(script);
  });
}

function requestGoogleToken(oauth, email, scopes) {
  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: googleHealthClientId,
      scope: ['openid', 'email', ...scopes].join(' '),
      hint: email,
      callback: result => {
        if (result.access_token) {
          resolve(result);
          return;
        }
        const message = result.error === 'access_denied' ? 'Google Health access was declined.'
          : 'Google declined authorization.';
        reject(new HealthError(message, 0));
      },
      error_callback: error => reject(new HealthError(error.type === 'popup_failed_to_open'
        ? 'Google sign-in could not open.' : 'Google Health authorization closed.', 0)),
    });
    client.requestAccessToken({prompt: ''});
  });
}

async function requestHealthAccess(sdk, email, scopes = healthScopes) {
  const dialog = byId('health-consent');
  const oauth = await sdk;
  dialog.querySelector('p').hidden = scopes !== healthScopes;
  return new Promise((resolve, reject) => {
    const next = dialog.querySelector('button[value=continue]');
    function closed() {
      next.removeEventListener('click', proceed);
      resolve(null);
    }
    function proceed(event) {
      event.preventDefault();
      dialog.removeEventListener('close', closed);
      dialog.close();
      requestGoogleToken(oauth, email, scopes).then(resolve, reject);
    }
    dialog.addEventListener('close', closed, {once:true});
    next.addEventListener('click', proceed, {once:true});
    dialog.showModal();
  });
}
