import {firebaseConfig, googleHealthClientId} from './config.js';
import {localDate, shiftDate} from './calendar.mjs';
import {checkIdentity, fetchDay, googleClient, healthScopes} from './google-health.mjs';
import {buildSnapshot, canReplace} from './snapshot.mjs';
import {dayLabel, renderHours, renderReport} from './report.js';

const byId = id => document.getElementById(id);
const accountStatus = byId('account-status');

if (!firebaseConfig) {
  accountStatus.textContent = 'Firebase setup pending.';
} else {
  start().catch(() => { accountStatus.textContent = 'Could not connect to Firebase.'; });
}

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
  const views = document.querySelector('.views');
  const status = byId('status');
  const generate = byId('generate');
  const googleSdk = googleHealthClientId ? loadGoogleIdentity() : null;
  // Observe the load error even if the owner never presses the button.
  googleSdk?.catch(() => {});

  let owner;
  let reportDate;
  let snapshot;
  let selectionId = 0;
  let authenticationId = 0;
  let busy = false;
  let selectedView = 'daily';

  function draw() {
    report.replaceChildren();
    byId('hourly-table').replaceChildren();
    views.hidden = !snapshot;
    report.hidden = !snapshot || selectedView !== 'daily';
    hours.hidden = !snapshot || selectedView !== 'hourly';
    if (!snapshot) return;
    if (selectedView === 'daily') renderReport(report, snapshot);
    else renderHours(byId('hourly-table'), snapshot.hourly, byId('hourly-metric').value);
  }

  function controls() {
    dateInput.max = localDate();
    dateInput.disabled = byId('previous').disabled = busy;
    byId('next').disabled = busy || reportDate >= dateInput.max;
    generate.hidden = !googleSdk;
    generate.disabled = busy;
  }

  const refFor = (uid, date) => doc(db, 'users', uid, 'healthDays', date);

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
    snapshot = undefined;
    draw();
    status.textContent = 'Loading…';
    try {
      const result = await getDocFromServer(refFor(owner.uid, date));
      if (selection !== selectionId) return;
      snapshot = result.data();
      status.textContent = snapshot?.unavailable?.length ? 'Some metrics are unavailable.'
        : snapshot ? '' : 'No saved report.';
      draw();
    } catch {
      if (selection === selectionId) status.textContent = 'Could not load this report.';
    }
  }

  byId('sign-in').addEventListener('click', async () => {
    byId('sign-in').disabled = true;
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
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
  onAuthStateChanged(auth, async user => {
    const authentication = ++authenticationId;
    ++selectionId;
    owner = snapshot = undefined;
    busy = false;
    dashboard.hidden = true;
    byId('account').hidden = false;
    byId('sign-out').hidden = !user;
    byId('sign-in').hidden = !!user;
    draw();
    accountStatus.textContent = user ? 'Checking access…' : '';
    if (!user) return;
    try {
      const access = await getDocFromServer(doc(db, 'healthOwners', user.uid));
      if (authentication !== authenticationId) return;
      if (!access.data()?.enabled || !user.email) {
        accountStatus.textContent = 'Report access pending.';
        return;
      }
      owner = user;
      byId('account').hidden = true;
      dashboard.hidden = false;
      await read(shiftDate(localDate(), -1));
    } catch {
      if (authentication === authenticationId) accountStatus.textContent = 'Could not verify report access.';
    }
  });

  byId('previous').addEventListener('click', () => read(shiftDate(reportDate, -1)));
  byId('next').addEventListener('click', () => read(shiftDate(reportDate, 1)));
  dateInput.addEventListener('change', () => read(dateInput.value));
  for (const view of ['daily', 'hourly']) {
    byId(view).addEventListener('click', () => {
      selectedView = view;
      for (const button of ['daily', 'hourly']) byId(button).setAttribute('aria-pressed', String(button === view));
      draw();
    });
  }
  byId('hourly-metric').addEventListener('change', draw);

  generate.addEventListener('click', async () => {
    if (!owner || busy) return;
    const user = owner;
    const date = reportDate;
    const selection = ++selectionId;
    busy = true;
    controls();
    status.textContent = 'Generating…';
    try {
      const token = await requestHealthAccess(googleSdk, user.email);
      if (!token || selection !== selectionId) {
        if (selection === selectionId) status.textContent = '';
        return;
      }
      const fetchedAt = new Date().toISOString();
      const request = googleClient(token.access_token);
      await checkIdentity(request, user.email);
      const result = await fetchDay({request, date, scopes: token.scope?.split(/\s+/)});
      if (selection !== selectionId) return;
      const next = buildSnapshot(date, fetchedAt, result);
      const ref = refFor(user.uid, date);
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
      status.textContent = !saved.replaced ? 'Existing report kept.'
        : next.unavailable?.length ? 'Saved. Some metrics are unavailable.' : 'Saved.';
      draw();
    } catch (error) {
      if (selection === selectionId) {
        status.textContent = error.message === 'Google Health account does not match the report owner.'
          ? error.message : 'Could not generate the report.';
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
      ? resolve(window.google.accounts.oauth2) : reject(new Error('Google sign-in unavailable.'));
    script.onerror = () => reject(new Error('Google sign-in unavailable.'));
    document.head.append(script);
  });
}

function requestGoogleToken(oauth, email) {
  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: googleHealthClientId,
      scope: ['openid', 'email', ...healthScopes].join(' '),
      hint: email,
      callback: result => result.access_token ? resolve(result) : reject(new Error('Google Health authorization failed.')),
      error_callback: () => reject(new Error('Google Health authorization closed.')),
    });
    client.requestAccessToken({prompt: ''});
  });
}

async function requestHealthAccess(sdk, email) {
  const dialog = byId('health-consent');
  const oauth = await sdk;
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
      requestGoogleToken(oauth, email).then(resolve, reject);
    }
    dialog.addEventListener('close', closed, {once:true});
    next.addEventListener('click', proceed, {once:true});
    dialog.showModal();
  });
}
