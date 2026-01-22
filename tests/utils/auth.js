import encoding from 'k6/encoding';

/**
 * Returns a Basic Auth header using fixed USER_1_USERNAME and USER_1_PASSWORD
 * Ignores userId entirely.
 *
 * @returns {string|null}
 */
export function getBasicAuthHeader(userId) {
  // Always use HIGH_VOLUME_USER_1_USERNAME and HIGH_VOLUME_USER_1_PASSWORD (ignore userId)
  const usernameVar = 'HIGH_VOLUME_USER_1_USERNAME';
  const passwordVar = 'HIGH_VOLUME_USER_1_PASSWORD';

  const username = __ENV[usernameVar];
  const password = __ENV[passwordVar];

  if (!username || !password) {
    console.log(`[auth] Missing credentials: ${usernameVar} or ${passwordVar}`);
    return null;
  }

  console.log(`[auth] Loaded Basic Auth username=${username} userIds for userID=${userId}`);

  const credentials = `${username}:${password}`;
  const encodedCredentials = encoding.b64encode(credentials);

  return `Basic ${encodedCredentials}`;
}

/**
 * Adds HTTP Basic Auth header if USER_1 credentials exist.
 */
export function addBasicAuth(headers, userName) {
  const basicAuth = getBasicAuthHeader(); // userName ignored
  if (basicAuth) {
    headers['Authorization'] = basicAuth;
  }
  return headers;
}
