import {applicationDefault, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {localDate, shiftDate, timeZone} from '../site/calendar.mjs';
import {checkIdentity, fetchDay, googleClient} from '../site/google-health.mjs';
import {buildSnapshot, canReplace} from '../site/snapshot.mjs';

function setting(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function refreshGoogleToken() {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: setting('GOOGLE_HEALTH_CLIENT_ID'),
      client_secret: setting('GOOGLE_HEALTH_CLIENT_SECRET'),
      refresh_token: setting('GOOGLE_HEALTH_REFRESH_TOKEN'),
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Google Health OAuth refresh failed (HTTP ${response.status}).`);
  const token = await response.json();
  if (!token.access_token) throw new Error('Google OAuth did not issue an access token.');
  return token;
}

async function main() {
  const projectId = setting('FIREBASE_PROJECT_ID');
  const email = setting('HEALTH_OWNER_EMAIL').toLowerCase();
  const app = initializeApp({projectId, credential: applicationDefault()});
  const db = getFirestore(app);
  const owner = await getAuth(app).getUserByEmail(email);
  if (!owner.emailVerified || owner.disabled || !owner.providerData.some(provider => provider.providerId === 'google.com')) {
    throw new Error('Sign into Firebase with the owner’s Google account first.');
  }
  const ownerRef = db.doc(`healthOwners/${owner.uid}`);

  if (process.argv[2] === '--init-owner') {
    await ownerRef.set({enabled: true});
    console.log('Enabled the signed-in owner.');
    return;
  }
  if (!(await ownerRef.get()).data()?.enabled) throw new Error('Run the one-time owner initialization.');

  const date = process.env.HEALTH_REPORT_DATE || shiftDate(localDate(), -1);
  shiftDate(date, 0);
  if (date >= localDate()) throw new Error(`Choose a finished day in ${timeZone}.`);
  const fetchedAt = new Date().toISOString();
  const token = await refreshGoogleToken();
  const request = googleClient(token.access_token);
  await checkIdentity(request, email);
  const result = await fetchDay({request, date, scopes: token.scope?.split(/\s+/)});
  const snapshot = buildSnapshot(date, fetchedAt, result);
  const ref = db.doc(`users/${owner.uid}/healthDays/${date}`);
  const saved = await db.runTransaction(async transaction => {
    const current = await transaction.get(ref);
    if (!canReplace(current.data(), snapshot)) return false;
    transaction.set(ref, snapshot);
    return true;
  });
  if (!saved) throw new Error('Kept the existing report. It is newer or has wider Google Health access.');
  console.log(`Saved ${date} (${Buffer.byteLength(JSON.stringify(snapshot))} bytes of compact JSON).`);
  if (result.unavailable.length) console.log(`Unavailable data types: ${result.unavailable.join(', ')}.`);
}

main().catch(error => {
  // Keep OAuth responses, health data and credentials out of the workflow log.
  console.error(error.constructor === Error || error.constructor.name === 'HealthError'
    ? error.message : `Snapshot failed (${error.code ?? 'unexpected error'}).`);
  process.exitCode = 1;
});
