# Health

A private, phone-sized daily summary for Fitbit and Google Health. The website reads one Firestore document for the selected date. The scheduled GitHub Actions job saves yesterday’s report at midnight in Europe/London. The **Generate now** button can save or update a selected day, including today.

## Connect a Firebase project

Use a dedicated Firebase project on Spark with a Firestore database and the Google sign-in provider enabled. These Firestore rules are the complete ruleset for that project. The public web config belongs in `site/config.js`. Authorize the domain serving the report, such as `maxbye.co`, in Firebase Authentication.

Deploy the rules and collection index exemption with `firebase deploy --only firestore --project PROJECT_ID`. There is no Firebase Functions deployment.

Sign in to the report once to create the Firebase Auth user. With administrator Application Default Credentials, set `FIREBASE_PROJECT_ID` and `HEALTH_OWNER_EMAIL`, then run `npm ci` and `npm run sync -- --init-owner` to enable that account. The website checks the owner marker before reading or writing any report.

## Connect Google Health

Enable the [Google Health API](https://developers.google.com/health/setup) and create a Web OAuth client. Add your report origin, such as `https://maxbye.co`, to Authorized JavaScript origins and set `googleHealthClientId` in `site/config.js`. The browser asks for read access when the owner generates a report.

For scheduled runs, authorize the same Google account with offline access and the scopes exported by `site/google-health.mjs`, plus `openid email`. The [Google OAuth Playground setup](https://developers.google.com/health/codelabs/make-your-first-api-call-using-oauth2-playground) can issue the refresh token with your OAuth client. Google expires refresh tokens after seven days while the consent screen is in Testing. Keep the client secret and refresh token in repository secrets.

## Enable midnight saving

Set up [Workload Identity Federation for GitHub Actions](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines#github-actions) for the Firebase project. Restrict federation to the Health repository’s default branch. Grant its service account the Cloud Datastore User and Firebase Authentication Viewer roles. Add these settings to the Health repository.

| Repository variables | Repository secrets |
| --- | --- |
| `FIREBASE_PROJECT_ID` | `HEALTH_OWNER_EMAIL` |
| `FIREBASE_WORKLOAD_IDENTITY_PROVIDER` | `GOOGLE_HEALTH_CLIENT_SECRET` |
| `FIREBASE_SERVICE_ACCOUNT` | `GOOGLE_HEALTH_REFRESH_TOKEN` |
| `GOOGLE_HEALTH_CLIENT_ID` | |
| `HEALTH_SYNC_ENABLED=true` | |

Run **Health snapshot** once through Actions. The optional date input can regenerate a completed day. Set `HEALTH_SYNC_ENABLED` to `true` after a successful run. GitHub can delay the scheduled start under load, especially on the hour, and disables scheduled workflows on inactive public repositories after 60 days. [GitHub schedule behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

## Data and verification

Reports use `users/{uid}/healthDays/{YYYY-MM-DD}`. One transaction upserts the document. Older or less complete runs leave existing data in place. Hourly records have UTC keys to distinguish repeated local hours. Sleep belongs to its wake day and workouts retain their recorded interval and active duration. Snapshots keep daily metrics, hourly summaries and compact session records. Raw samples, locations, ECG waveforms and food records stay out of Firestore. Google scopes and devices determine which metrics are available.

Serve the frontend locally with `python3 -m http.server --directory site`. Run `npm test` to check normalization, DST, safe replacement and simulated API responses.
