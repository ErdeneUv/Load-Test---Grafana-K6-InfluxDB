import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');

// Load configuration from environment variables
const baseUrl = __ENV.BC_API_BASE_URL;
const authHeader = __ENV.AUTH_HEADER_NAME || 'X-Shared-Secret';
const authSecret = __ENV.BC_API_SHARED_SECRET;
const environment = __ENV.ENVIRONMENT || 'unknown';

// Test parameters from environment variables with defaults
const DURATION = __ENV.DURATION || '5m';
const VUS = parseInt(__ENV.VUS || '10');
const SPIKE_VUS = parseInt(__ENV.SPIKE_VUS || VUS * 10); // Default spike is 10x base load

export const options = {
  stages: [
    { duration: '1m', target: VUS },                  // Ramp-up to baseline
    { duration: '2m', target: VUS },                  // Stay at baseline
    { duration: '30s', target: SPIKE_VUS },           // Spike to high load
    { duration: DURATION, target: SPIKE_VUS },        // Maintain spike
    { duration: '30s', target: VUS },                 // Drop back to baseline
    { duration: '2m', target: VUS },                  // Recover at baseline
    { duration: '1m', target: 0 },                    // Ramp-down
  ],
  thresholds: {
    http_req_duration: ['p(95)<1000'],                // More lenient during spike
    http_req_failed: ['rate<0.1'],                    // Allow slightly higher error rate
    errors: ['rate<0.1'],
  },
  tags: {
    test_type: 'spike',
    api: 'bc-api',
    environment: environment,
  },
};

export default function () {
  const headers = {
    [authHeader]: authSecret,
    'Content-Type': 'application/json',
  };

  // Test reporting endpoint
  let response = http.get(`${baseUrl}/api/reporting`, {
    headers: headers,
    tags: { endpoint: 'reporting', name: 'GET /api/reporting' },
  });
  
  check(response, {
    'reporting endpoint status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);

  sleep(1);

  // Test collections endpoint
  response = http.get(`${baseUrl}/api/collections`, {
    headers: headers,
    tags: { endpoint: 'collections', name: 'GET /api/collections' },
  });
  
  check(response, {
    'collections endpoint status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);

  sleep(1);

  // Test collection items endpoint
  response = http.get(`${baseUrl}/api/collection-items`, {
    headers: headers,
    tags: { endpoint: 'collection-items', name: 'GET /api/collection-items' },
  });
  
  check(response, {
    'collection items endpoint status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);

  sleep(1);

  // Test product info endpoint
  response = http.get(`${baseUrl}/api/product-info`, {
    headers: headers,
    tags: { endpoint: 'product-info', name: 'GET /api/product-info' },
  });
  
  check(response, {
    'product info endpoint status is 200': (r) => r.status === 200,
  }) || errorRate.add(1);

  sleep(1);
}

export function handleSummary(data) {
  return {
    'stdout': textSummary(data, { indent: ' ', enableColors: true }),
  };
}

function textSummary(data, options) {
  const indent = options.indent || '';
  const enableColors = options.enableColors || false;
  
  let summary = `\n${indent}Spike Test Summary - BC API\n`;
  summary += `${indent}=====================================\n\n`;
  summary += `${indent}Environment: ${environment}\n`;
  summary += `${indent}Baseline VUs: ${VUS}\n`;
  summary += `${indent}Spike VUs: ${SPIKE_VUS}\n`;
  summary += `${indent}Spike Duration: ${DURATION}\n\n`;
  
  if (data.metrics.http_reqs) {
    summary += `${indent}Total Requests: ${data.metrics.http_reqs.values.count}\n`;
  }
  
  if (data.metrics.http_req_duration) {
    summary += `${indent}Response Time (avg): ${data.metrics.http_req_duration.values.avg.toFixed(2)}ms\n`;
    summary += `${indent}Response Time (p95): ${data.metrics.http_req_duration.values['p(95)'].toFixed(2)}ms\n`;
    summary += `${indent}Response Time (p99): ${data.metrics.http_req_duration.values['p(99)'].toFixed(2)}ms\n`;
    summary += `${indent}Response Time (max): ${data.metrics.http_req_duration.values.max.toFixed(2)}ms\n`;
  }
  
  if (data.metrics.http_req_failed) {
    const failRate = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
    summary += `${indent}Failed Requests: ${failRate}%\n`;
  }
  
  summary += `\n${indent}View detailed results in Grafana: http://localhost:3000\n`;
  
  return summary;
}
