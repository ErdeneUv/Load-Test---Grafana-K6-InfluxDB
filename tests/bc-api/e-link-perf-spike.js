import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { addBasicAuth } from '../utils/auth.js';

// Metrics
const errorRate = new Rate('errors');
const linkPerfDuration = new Trend('link_performance_duration_ms');

// Load configuration from environment variables
// DRUPAL_BASE_URL should point at the Drupal app domain, e.g. https://stage.example.net
const baseUrl = __ENV.DRUPAL_BASE_URL;
const environment = __ENV.ENVIRONMENT || 'unknown';

// User configuration for LPR (see LINK-PERFORMANCE-README.md)
// userId values from this file are used:
//  - in the link-performance request as `userId`
//  - as keys for HTTP Basic Auth via utils/auth.js
const usersFile = open('/config/link-perf-stress-users.json');
const usersConfig = JSON.parse(usersFile);

// Endpoint
const endpoint = '/api/reporting/link-performance';

// Spike test parameters
// DURATION: how long to hold the spike phase (e.g. 1m, 2m, 5m)
// VUS: baseline number of virtual users before/after the spike
// SPIKE_VUS: spike load; default is 10x baseline like the generic spike.js
const DURATION = __ENV.DURATION || '5m';
const BASE_VUS = parseInt(__ENV.VUS || '10', 10);
const SPIKE_VUS = parseInt(__ENV.SPIKE_VUS || (BASE_VUS * 10), 10);

// Distribution (same model as link-perf-stress.js)
const HIGH_PCT = usersConfig.distribution?.highVolumePercentage ?? 0.3;
const LOW_PCT = usersConfig.distribution?.lowVolumePercentage ?? 0.7;
const HIGH_USERS = usersConfig.highVolumeUsers || [];
const LOW_USERS = usersConfig.lowVolumeUsers || [];

// ------------ Helpers ------------

// Pick a high-volume or low-volume user for this iteration
function pickUser() {
  const r = Math.random();

  if (r < HIGH_PCT && HIGH_USERS.length > 0) {
    return HIGH_USERS[Math.floor(Math.random() * HIGH_USERS.length)];
  }

  if (LOW_USERS.length > 0) {
    return LOW_USERS[Math.floor(Math.random() * LOW_USERS.length)];
  }

  throw new Error('No users configured in link-perf-stress-users.json');
}

// HAR-derived defaults (override via .env if needed)
const HAR_LONG_RANGE_START = __ENV.LPR_LONG_RANGE_START || '2025-08-18';
const HAR_SHORT_RANGE_START = __ENV.LPR_SHORT_RANGE_START || '2025-10-18';
const HAR_RANGE_END = __ENV.LPR_RANGE_END || '2025-11-18';
const HAR_BRAND_ID = __ENV.LPR_BRAND_ID || '105';

// Sort fields to randomize between (LPR UI sorts by these)
const SORT_FIELDS = ['sales', 'conversionRate', 'clicks', 'payout', 'orders'];

function randomSortField() {
  const idx = Math.floor(Math.random() * SORT_FIELDS.length);
  return SORT_FIELDS[idx];
}

// Build URL with query object
function buildUrl(query) {
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  return `${baseUrl}${endpoint}?${qs}`;
}

// In-test debug helper: log details for FAILED requests
function logRequestFailure(label, url, headers, res) {
  console.log('\n===== LPR REQUEST FAILED =====');
  console.log(`Label: ${label}`);
  console.log(`URL: ${url}`);
  console.log('Request headers:', JSON.stringify(headers, null, 2));
  console.log('Status:', res.status);
  console.log('Response headers:', JSON.stringify(res.headers, null, 2));

  const bodySnippet = res.body ? res.body.substring(0, 500) : null; // limit to avoid huge logs
  console.log('Response body snippet:', bodySnippet);
  console.log('==============================\n');
}

// ------------ k6 options (spike pattern, mirroring spike.js) ------------

export const options = {
  stages: [
    { duration: '1m', target: BASE_VUS },       // Ramp-up to baseline
    { duration: '2m', target: BASE_VUS },       // Hold baseline
    { duration: '30s', target: SPIKE_VUS },     // Spike quickly
    { duration: DURATION, target: SPIKE_VUS },  // Hold spike
    { duration: '30s', target: BASE_VUS },      // Drop back to baseline
    { duration: '2m', target: BASE_VUS },       // Recover at baseline
    { duration: '1m', target: 0 },              // Ramp-down
  ],
  thresholds: {
    http_req_failed: ['rate<0.1'], // slightly looser during spike
    errors: ['rate<0.1'],
    // keep LPR-specific latency expectations
    link_performance_duration_ms: ['p(95)<1000', 'p(99)<2000'],
  },
  tags: {
    test_type: 'spike',
    api: 'bc-api',
    environment: environment,
    endpoint: 'link-performance',
  },
};

// ------------ Main test ------------

export default function () {
  if (!baseUrl) {
    throw new Error(
      'DRUPAL_BASE_URL is not defined. Please set it in your .env.<env> file.'
    );
  }

  const user = pickUser();

  // If tier is not explicitly provided in config, infer from naming convention
  const userTier =
    user?.tier || (user.userId && user.userId.startsWith('high_') ? 'high' : 'low');

  // Base headers
  let headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  // HTTP Basic Auth:
  // Per README + LINK-PERFORMANCE-README:
  //   userId: "high_volume_user_1"
  //   -> env: HIGH_VOLUME_USER_1_USERNAME / HIGH_VOLUME_USER_1_PASSWORD
  headers = addBasicAuth(headers, user.userId);

  const steps = [
    // 1–2: Long range, page 1 & 2
    { range: 'long', page: '1', direction: 'desc', brand: false },
    { range: 'long', page: '2', direction: 'desc', brand: false },

    // 3–4: Long range again, page 1 & 2 (different random sorts)
    { range: 'long', page: '1', direction: 'desc', brand: false },
    { range: 'long', page: '2', direction: 'desc', brand: false },

    // 5: Shorter range, page 1
    { range: 'short', page: '1', direction: 'asc', brand: false },

    // 6–8: Brand filter applied
    { range: 'long', page: '1', direction: 'desc', brand: true },
    { range: 'long', page: '1', direction: 'desc', brand: true },
    { range: 'long', page: '1', direction: 'asc', brand: true },
  ];

  group('LPR Spike Journey from HAR (config-based users + random sorts)', () => {
    for (const step of steps) {
      const sort = randomSortField();
      const periodStart =
        step.range === 'short' ? HAR_SHORT_RANGE_START : HAR_LONG_RANGE_START;

      const query = {
        page: step.page,
        limit: '25',
        sort,
        direction: step.direction,
        periodStart,
        periodEnd: HAR_RANGE_END,
        // IMPORTANT: userId from config is used in the request (not an auth-only id)
        userId: user.userId,
      };

      if (step.brand) {
        query.brandId = HAR_BRAND_ID;
      }

      const label = `LPR - ${sort} ${step.direction} (${step.range} range${
        step.brand ? ', brand filter' : ''
      }, page ${step.page})`;

      const url = buildUrl(query);

      const res = http.get(url, {
        headers,
        tags: {
          name: `link-performance (${label})`,
          method: 'GET',
          user_tier: userTier,
          lpr_user_id: user.userId,
        },
      });

      linkPerfDuration.add(res.timings.duration);

      const ok = check(res, {
        'status is 200': (r) => r.status === 200,
      });

      if (!ok) {
        logRequestFailure(label, url, headers, res);
        errorRate.add(1);
      }

      // Think time between UI interactions
      sleep(0.5);
    }
  });
}

// ------------ Summary ------------

export function handleSummary(data) {
  return {
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
  };
}

function textSummary(data, options) {
  const indent = options.indent || '';

  let summary = `\n${indent}Spike Test Summary - Link Performance\n`;
  summary += `${indent}====================================\n\n`;
  summary += `${indent}Environment: ${environment}\n`;
  summary += `${indent}Baseline VUs: ${BASE_VUS}\n`;
  summary += `${indent}Spike VUs: ${SPIKE_VUS}\n`;
  summary += `${indent}Spike Duration: ${DURATION}\n`;
  summary += `${indent}Distribution: High ${Math.round(
    HIGH_PCT * 100
  )}% / Low ${Math.round(LOW_PCT * 100)}%\n`;
  summary += `${indent}High users: ${HIGH_USERS.length}, Low users: ${LOW_USERS.length}\n`;

  const httpReqs = data.metrics.http_reqs && data.metrics.http_reqs.values;
  if (httpReqs && httpReqs.count != null) {
    summary += `${indent}Total Requests: ${httpReqs.count}\n`;
  }

  const lpMetric =
    data.metrics['link_performance_duration_ms'] &&
    data.metrics['link_performance_duration_ms'].values;

  if (lpMetric) {
    if (lpMetric.med != null) {
      summary += `${indent}Latency p50: ${lpMetric.med.toFixed(2)}ms\n`;
    }
    if (lpMetric['p(95)'] != null) {
      summary += `${indent}Latency p95: ${lpMetric['p(95)'].toFixed(2)}ms\n`;
    }
    if (lpMetric['p(99)'] != null) {
      summary += `${indent}Latency p99: ${lpMetric['p(99)'].toFixed(2)}ms\n`;
    }
  }

  const failed =
    data.metrics.http_req_failed && data.metrics.http_req_failed.values;
  if (failed && failed.rate != null) {
    const failRate = (failed.rate * 100).toFixed(2);
    summary += `${indent}Failed Requests: ${failRate}%\n`;
  }

  summary += `\n${indent}View details in Grafana: http://localhost:3000\n`;
  return summary;
}
