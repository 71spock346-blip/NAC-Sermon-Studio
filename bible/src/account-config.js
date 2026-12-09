/*
 * The account service the app signs in with: Firebase Authentication, in a
 * Firebase project of the minister's own (Google's own sign-in service, free
 * at this size). These values are the project's public web config, the same
 * ones every page of a Firebase app carries: they name the project, they are
 * not a secret, and nothing opens with them alone. What keeps the data safe
 * is the sign-in itself: the server (api/sync.js) hands an account's copy
 * only to a device that holds a valid, fresh token for that account.
 *
 * `enabled` is false until the project exists and its config is filled in
 * here (the project "NAC Study Bible", made by the minister on 2026-12-09);
 * while it is false the app shows no Sign in anywhere and works as it did,
 * with the sync code. account.js (the device) and api/sync.js (the
 * server) both read this file, so the two always name the same project.
 *
 * `sdk` is where the Firebase browser SDK is fetched from (its official CDN,
 * pinned to one version); sw.js keeps a copy on the device once fetched.
 */
export const ACCOUNT = {
  enabled: true,
  apiKey: 'AIzaSyBGm3d1P9WcCn6GPnqsfIyBrpFYT9gE6WU',
  authDomain: 'nac-study-bible.firebaseapp.com',
  projectId: 'nac-study-bible',
  appId: '1:205640811479:web:a93053ce1d93d45aa44192',
  sdk: 'https://www.gstatic.com/firebasejs/13.4.0/',
};
