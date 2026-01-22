import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');

// Load configuration from environment variables
const baseUrl = __ENV.IMAGE_ASSET_BASE_URL;
const authHeader = __ENV.AUTH_HEADER_NAME || 'X-Shared-Secret';
const authSecret = __ENV.IMAGE_ASSET_SHARED_SECRET;
const environment = __ENV.ENVIRONMENT || 'unknown';

// Test parameters from environment variables with defaults
const DURATION = __ENV.DURATION || '10m';
const VUS = parseInt(__ENV.VUS || '10');
const RPS = parseInt(__ENV.RPS || '50');

// Calculate request rate per VU
const requestsPerVU = Math.ceil(RPS / VUS);

export const options = {
  stages: [
    { duration: '2m', target: VUS },           // Ramp-up to target VUs
    { duration: DURATION, target: VUS },       // Stay at target VUs (soak)
    { duration: '2m', target: 0 },             // Ramp-down to 0 VUs
  ],
  thresholds: {
    http_req_duration: ['p(95)<300'],          // 95% of requests should be below 300ms
    http_req_failed: ['rate<0.05'],            // Error rate should be less than 5%
    errors: ['rate<0.05'],
  },
  tags: {
    test_type: 'soak',
    api: 'image-asset',
    environment: environment,
  },
};

export default function () {
  const headers = {
    [authHeader]: authSecret,
    'Content-Type': 'application/json',
  };

  // Test health check endpoint
  const response = http.get(`${baseUrl}/health-check`, {
    headers: headers,
    tags: { endpoint: 'health-check', name: 'GET /health-check' },
  });
  
  check(response, {
    'health check endpoint status is 200': (r) => r.status === 200,
    'health check response is ok': (r) => r.body.includes('ok'),
  }) || errorRate.add(1);

  // Control request rate
  sleep(Math.max(0.1, 60 / requestsPerVU));
}

export function handleSummary(data) {
  return {
    'stdout': textSummary(data, { indent: ' ', enableColors: true }),
  };
}

function textSummary(data, options) {
  const indent = options.indent || '';
  const enableColors = options.enableColors || false;
  
  let summary = `\n${indent}Soak Test Summary - Image Asset API\n`;
  summary += `${indent}=====================================\n\n`;
  summary += `${indent}Environment: ${environment}\n`;
  summary += `${indent}Duration: ${DURATION}\n`;
  summary += `${indent}Virtual Users: ${VUS}\n`;
  summary += `${indent}Target RPS: ${RPS}\n\n`;
  
  if (data.metrics.http_reqs) {
    summary += `${indent}Total Requests: ${data.metrics.http_reqs.values.count}\n`;
    summary += `${indent}Actual RPS: ${data.metrics.http_reqs.values.rate.toFixed(2)}\n`;
  }
  
  if (data.metrics.http_req_duration) {
    summary += `${indent}Response Time (avg): ${data.metrics.http_req_duration.values.avg.toFixed(2)}ms\n`;
    summary += `${indent}Response Time (p50): ${data.metrics.http_req_duration.values.med.toFixed(2)}ms\n`;
    summary += `${indent}Response Time (p95): ${data.metrics.http_req_duration.values['p(95)'].toFixed(2)}ms\n`;
    summary += `${indent}Response Time (p99): ${data.metrics.http_req_duration.values['p(99)'].toFixed(2)}ms\n`;
  }
  
  if (data.metrics.http_req_failed) {
    const failRate = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
    summary += `${indent}Failed Requests: ${failRate}%\n`;
  }
  
  summary += `\n${indent}View detailed results in Grafana: http://localhost:3000\n`;
  
  return summary;
}
