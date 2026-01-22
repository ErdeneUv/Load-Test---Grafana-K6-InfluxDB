import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');
const headerDuration = new Trend('collection_header_duration_ms');
const itemsDuration = new Trend('collection_items_duration_ms');

// Load configuration from environment variables
const baseUrl = __ENV.BC_API_BASE_URL; // e.g. https://bc-api.staging.bc.net
const authHeader = __ENV.AUTH_HEADER_NAME || 'X-Shared-Secret';
const authSecret = __ENV.BC_API_SHARED_SECRET;
const environment = __ENV.ENVIRONMENT || 'unknown';

// Test parameters from environment variables with defaults
const DURATION = __ENV.DURATION || '10m';
const VUS = parseInt(__ENV.VUS || '10', 10);
const RPS = parseInt(__ENV.RPS || '50', 10);

// Collection UUIDs (slug after the last "/")
// Can be overridden with env var COLLECTION_UUIDS="uuid1,uuid2,..."
const DEFAULT_COLLECTION_UUIDS = [
  '272899a8-cd02-44a1-8a80-d1c4e0df5fcc',
  '666c3870-baec-4096-909b-dffb34aefe77',
  '9f58dd90-b753-4824-b0b2-513058df8b0c',
];

const COLLECTION_UUIDS = (__ENV.COLLECTION_UUIDS
  ? __ENV.COLLECTION_UUIDS.split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_COLLECTION_UUIDS
);

// Each iteration makes 2 requests: header + items
const requestsPerIteration = 2;

// k6 options: soak-like pattern focused on shoppers page usage
export const options = {
  stages: [
    { duration: '2m', target: VUS },     // Ramp-up
    { duration: DURATION, target: VUS }, // Soak at target VUs
    { duration: '2m', target: 0 },       // Ramp-down
  ],
  thresholds: {
    http_req_duration: ['p(95)<800'],
    http_req_failed: ['rate<0.05'],
    errors: ['rate<0.05'],
    collection_header_duration_ms: ['p(95)<800', 'p(99)<1500'],
    collection_items_duration_ms: ['p(95)<800', 'p(99)<1500'],
  },
  tags: {
    test_type: 'soak',
    api: 'bc-api',
    environment: environment,
  },
};

// Simple helper to pick a random collection UUID
function pickCollectionUuid() {
  const idx = Math.floor(Math.random() * COLLECTION_UUIDS.length);
  return COLLECTION_UUIDS[idx];
}

function debugRequest(label, url, params, res) {
  if (res.status === 200) return; // Only log failures

  console.log(`\n[DEBUG - ${label}] Request Failed`);
  console.log(`URL: ${url}`);
  
  console.log("Sent Headers:");
  for (const [key, value] of Object.entries(params.headers || {})) {
    const safeValue = key.toLowerCase().includes('secret') || key.toLowerCase().includes('auth')
      ? '***REDACTED***'
      : value;
    console.log(`  ${key}: ${safeValue}`);
  }

  console.log(`Status: ${res.status}`);
  console.log(`Timings: ${JSON.stringify(res.timings)}`);

  const bodyPreview = res.body
    ? res.body.substring(0, 500)
    : "<no body>";

  console.log(`Response Body (first 500 chars):\n${bodyPreview}`);
  console.log(`--------------------------------------------\n`);
}

export default function () {
  if (!baseUrl) {
    throw new Error('bc_API_BASE_URL is not defined. Please set it in your .env.<env> file.');
  }

  const headers = {
    [authHeader]: authSecret,
    'Content-Type': 'application/json',
  };

  const collectionUuid = pickCollectionUuid();

  // 1. Collection header (shoppers page header section)
  const headerUrl = `${baseUrl}/api/collections/${collectionUuid}`;
  const headerRes = http.get(headerUrl, {
    headers,
    tags: {
      endpoint: 'collection-header',
      name: 'GET /api/collections/:uuid',
      collection_uuid: collectionUuid,
    },
  });

  debugRequest('HEADER', headerUrl, { headers }, headerRes);

  headerDuration.add(headerRes.timings.duration);

  check(headerRes, {
    'header status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);

  // 2. Collection items (product cards on shoppers page)
  const itemsUrl = `${baseUrl}/api/collections/${collectionUuid}/items`;
  const itemsRes = http.get(itemsUrl, {
    headers,
    tags: {
      endpoint: 'collection-items',
      name: 'GET /api/collections/:uuid/items',
      collection_uuid: collectionUuid,
    },
  });

  debugRequest('ITEMS', itemsUrl, { headers }, itemsRes);

  itemsDuration.add(itemsRes.timings.duration);

  check(itemsRes, {
    'items status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);

  // Control request rate per VU to approximate target RPS.
  // Each iteration makes `requestsPerIteration` requests (header + items).
  // We want:
  //   RPS ≈ VUS * (requestsPerIteration / secondsPerIteration)
  // → secondsPerIteration ≈ (VUS * requestsPerIteration) / RPS
  if (RPS > 0 && VUS > 0) {
    const secondsPerIteration = (VUS * requestsPerIteration) / RPS;
    const sleepTime = Math.max(0.1, secondsPerIteration);
    sleep(sleepTime);
  } else {
    // Fallback if someone misconfigures env vars
    sleep(1);
  }
}

export function handleSummary(data) {
  return {
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
  };
}

function textSummary(data, options) {
  const indent = options.indent || '';
  const enableColors = options.enableColors || false; // if you’re using it

  let summary = `\n${indent}Shopper Test Summary - bc Collections\n`;
  summary += `${indent}=============================================\n\n`;
  summary += `${indent}Environment: ${environment}\n`;
  summary += `${indent}Duration: ${DURATION}\n`;
  summary += `${indent}Virtual Users: ${VUS}\n`;
  summary += `${indent}Target RPS: ${RPS}\n\n`;

  // Built-in metrics
  if (data.metrics.http_reqs && data.metrics.http_reqs.values) {
    summary += `${indent}Total Requests: ${data.metrics.http_reqs.values.count}\n`;
    if (data.metrics.http_reqs.values.rate != null) {
      summary += `${indent}Actual RPS: ${data.metrics.http_reqs.values.rate.toFixed(2)}\n`;
    }
  }

  if (data.metrics.http_req_duration && data.metrics.http_req_duration.values) {
    const dur = data.metrics.http_req_duration.values;
    if (dur.avg != null) summary += `${indent}Response Time (avg): ${dur.avg.toFixed(2)}ms\n`;
    if (dur.med != null) summary += `${indent}Response Time (p50): ${dur.med.toFixed(2)}ms\n`;
    if (dur['p(95)'] != null) summary += `${indent}Response Time (p95): ${dur['p(95)'].toFixed(2)}ms\n`;
    if (dur['p(99)'] != null) summary += `${indent}Response Time (p99): ${dur['p(99)'].toFixed(2)}ms\n`;
  }

  if (data.metrics.collection_header_duration_ms && data.metrics.collection_header_duration_ms.values) {
    const header = data.metrics.collection_header_duration_ms.values;
    if (header.avg != null) summary += `${indent}Header Duration (avg): ${header.avg.toFixed(2)}ms\n`;
    if (header['p(95)'] != null) summary += `${indent}Header Duration (p95): ${header['p(95)'].toFixed(2)}ms\n`;
  }

  if (data.metrics.http_req_failed && data.metrics.http_req_failed.values) {
    const rate = data.metrics.http_req_failed.values.rate;
    if (rate != null) {
      const failRate = (rate * 100).toFixed(2);
      summary += `${indent}Failed Requests: ${failRate}%\n`;
    }
  }

  summary += `\n${indent}View detailed results in Grafana: http://localhost:3000\n`;

  return summary;
}
