import http from 'k6/http';
import {check} from 'k6';
import {Rate, Trend} from 'k6/metrics';
import {addBasicAuth} from '../utils/auth.js';

// Metrics
const errorRate = new Rate('errors');
const linkPerfDuration = new Trend('link_performance_duration_ms');

// Load configuration from environment variables
const baseUrl = __ENV.DRUPAL_BASE_URL;
const environment = __ENV.ENVIRONMENT || 'unknown';

// Supply credentials for the configured users through env and convention
// See APPLYING_HTTP_BASIC_AUTH.md for details
const usersFile = open('/config/link-perf-stress-users.json');
const usersConfig = JSON.parse(usersFile);

// Endpoint
const endpoint = '/api/reporting/link-performance';

// Parameters
const DURATION = __ENV.DURATION || '10m';
const BASE_VUS = parseInt(__ENV.VUS || '10');
const SPIKE_VUS = parseInt(__ENV.SPIKE_VUS || (BASE_VUS * 3).toString());

// Distribution
const HIGH_PCT = usersConfig.distribution?.highVolumePercentage ?? 0.3;
const LOW_PCT = usersConfig.distribution?.lowVolumePercentage ?? 0.7;
const HIGH_USERS = usersConfig.highVolumeUsers || [];
const LOW_USERS = usersConfig.lowVolumeUsers || [];

function pickUser() {
  const r = Math.random();
  if (r < HIGH_PCT && HIGH_USERS.length > 0) {
    return HIGH_USERS[Math.floor(Math.random() * HIGH_USERS.length)];
  }
  return LOW_USERS[Math.floor(Math.random() * LOW_USERS.length)];
}

export const options = {
  thresholds: {
    http_req_failed: ['rate<0.05'],
    link_performance_duration_ms: ['p(95)<1000', 'p(99)<2000'],
  },
  stages: [
    { duration: '2m', target: BASE_VUS },          // ramp to baseline
    { duration: '3m', target: BASE_VUS },          // hold baseline
    { duration: '2m', target: SPIKE_VUS },         // spike up
    { duration: DURATION, target: SPIKE_VUS },     // hold spike
    { duration: '2m', target: BASE_VUS },          // recover to baseline
    { duration: '2m', target: 0 },                 // ramp down
  ],
  tags: {
    test_type: 'stress',
    api: 'bc-api',
    environment: environment,
    endpoint: 'link-performance'
  },
};

export default function () {
  const user = pickUser();
  
  // Build headers, starting with required headers
  const headers = addBasicAuth({
      'Content-Type': 'application/json',
  }, user.userId);
  
  const url = `${baseUrl}${endpoint}`;

  const res = http.get(url, {
    headers,
    tags: { name: 'link-performance', method: 'GET', user_tier: user?.tier || (user.userId.startsWith('high_') ? 'high' : 'low') },
  });

  linkPerfDuration.add(res.timings.duration);

  check(res, {
    'status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);
}

export function handleSummary(data) {
  return {
    'stdout': textSummary(data, { indent: ' ', enableColors: true }),
  };
}

function textSummary(data, options) {
  const indent = options.indent || '';
  let summary = `\n${indent}Stress Test Summary - Link Performance\n`;
  summary += `${indent}======================================\n\n`;
  summary += `${indent}Environment: ${environment}\n`;
  summary += `${indent}Baseline VUs: ${BASE_VUS}\n`;
  summary += `${indent}Spike VUs: ${SPIKE_VUS}\n`;
  summary += `${indent}Distribution: High ${Math.round(HIGH_PCT*100)}% / Low ${Math.round(LOW_PCT*100)}%\n`;
  summary += `${indent}High users: ${HIGH_USERS.length}, Low users: ${LOW_USERS.length}\n`;

  if (data.metrics.http_reqs) {
    summary += `${indent}Total Requests: ${data.metrics.http_reqs.values.count}\n`;
  }
  if (data.metrics['link_performance_duration_ms']) {
    const m = data.metrics['link_performance_duration_ms'].values;
    summary += `${indent}Latency p50: ${m.med.toFixed(2)}ms\n`;
    summary += `${indent}Latency p95: ${m['p(95)'].toFixed(2)}ms\n`;
    summary += `${indent}Latency p99: ${m['p(99)'].toFixed(2)}ms\n`;
  }
  if (data.metrics.http_req_failed) {
    const failRate = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
    summary += `${indent}Failed Requests: ${failRate}%\n`;
  }

  summary += `\n${indent}View details in Grafana: http://localhost:3000\n`;
  return summary;
}
