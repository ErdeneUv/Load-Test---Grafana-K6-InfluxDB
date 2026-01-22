# Load Testing Examples

This document provides practical examples for running load tests with various configurations.

## Table of Contents
- [Basic Tests](#basic-tests)
- [Custom Parameters](#custom-parameters)
- [Direct Docker Compose Usage](#direct-docker-compose-usage)
- [Multiple Sequential Tests](#multiple-sequential-tests)
- [Advanced Scenarios](#advanced-scenarios)

## Basic Tests

### Soak Test - bc API (Staging)

```bash
./scripts/run-test.sh bc-api soak staging
```

**What it does**: Runs a 10-minute sustained load test with 10 VUs targeting 50 RPS against staging.

### Spike Test - Image Asset (Staging)

```bash
./scripts/run-test.sh image-asset spike staging
```

**What it does**: Runs a 5-minute spike test, jumping from 10 VUs to 100 VUs.

### Production Soak Test

```bash
./scripts/run-test.sh bc-api soak production
```

**What it does**: Tests production environment with default parameters.

## Custom Parameters

### Extended Soak Test (30 minutes)

```bash
./scripts/run-test.sh bc-api soak staging --duration=30m
```

**Use case**: Longer duration to detect memory leaks or gradual degradation.

### High Load Soak Test

```bash
./scripts/run-test.sh bc-api soak staging --duration=15m --vus=100 --rps=200
```

**Use case**: Simulating higher traffic volumes with 100 concurrent users generating 200 requests/second.

### Low Load Baseline Test

```bash
./scripts/run-test.sh image-asset soak staging --duration=5m --vus=5 --rps=10
```

**Use case**: Establishing baseline performance metrics with minimal load.

### Custom Spike Test

```bash
./scripts/run-test.sh bc-api spike production --duration=3m --vus=20 --spike-vus=200
```

**Use case**: Testing sudden traffic surge from 20 to 200 users in production.

### Extreme Spike Test

```bash
./scripts/run-test.sh image-asset spike staging --vus=5 --spike-vus=500 --duration=2m
```

**Use case**: Testing system behavior under extreme sudden load (5 → 500 VUs).

### Example: Progressive Load Testing

```bash
#!/bin/bash
# Gradually increase load to find breaking point

echo "Phase 1: Low Load (10 VUs)"
./scripts/run-test.sh bc-api soak staging --duration=5m --vus=10 --rps=20
sleep 30

echo "Phase 2: Medium Load (50 VUs)"
./scripts/run-test.sh bc-api soak staging --duration=5m --vus=50 --rps=100
sleep 30

echo "Phase 3: High Load (100 VUs)"
./scripts/run-test.sh bc-api soak staging --duration=5m --vus=100 --rps=200
sleep 30

echo "Phase 4: Very High Load (200 VUs)"
./scripts/run-test.sh bc-api soak staging --duration=5m --vus=200 --rps=400

echo "Progressive load test complete!"
```

## HTTP Basic Auth Examples

### Example 1: User Journey Test with HTTP Basic Auth

Some tests simulate multiple users with individual credentials. Here's how to configure HTTP Basic Auth for users in the `link-perf-stress` test.

**Step 1: Review your user configuration**

In `config/link-perf-stress-users.json`:
```json
{
  "highVolumeUsers": [
    {"userId": "high_volume_user_1"},
    {"userId": "high_volume_user_2"}
  ],
  "lowVolumeUsers": [
    {"userId": "low_volume_user_1"},
    {"userId": "low_volume_user_2"}
  ]
}
```

**Step 2: Add credentials to your .env file**

In `.env.staging`:
```bash
# HTTP Basic Auth Credentials
HIGH_VOLUME_USER_1_USERNAME=alice@company.com
HIGH_VOLUME_USER_1_PASSWORD=alice_secret_123

HIGH_VOLUME_USER_2_USERNAME=bob@company.com
HIGH_VOLUME_USER_2_PASSWORD=bob_secret_456

LOW_VOLUME_USER_1_USERNAME=charlie@company.com
LOW_VOLUME_USER_1_PASSWORD=charlie_secret_789

LOW_VOLUME_USER_2_USERNAME=dana@company.com
LOW_VOLUME_USER_2_PASSWORD=dana_secret_012
```

**Step 3: Run the test**

```bash
./scripts/run-test.sh bc-api link-perf-stress staging --duration=5m --vus=20
```

**What happens**: Each virtual user randomly picks a userId from the configuration. The test automatically:
1. Looks up the credentials for that userId using the naming convention
2. Constructs an HTTP Basic Auth header with the credentials
3. Sends requests with both the `X-Shared-Secret` header AND the `Authorization: Basic ...` header

### Example 2: Mixed Authentication Scenarios

You can configure credentials for only some users. Users without credentials will make requests without supplying
HTTP Basic Auth.

**Partial credentials in `.env.staging`:**
```bash
# Only configure credentials for high-volume users
HIGH_VOLUME_USER_1_USERNAME=alice@company.com
HIGH_VOLUME_USER_1_PASSWORD=alice_secret_123

HIGH_VOLUME_USER_2_USERNAME=bob@company.com
HIGH_VOLUME_USER_2_PASSWORD=bob_secret_456

# Low-volume users have no credentials configured
# They will send requests without HTTP Basic Auth
```

**Run the test:**
```bash
./scripts/run-test.sh bc-api link-perf-stress staging --duration=5m
```

**Result**: 
- `high_volume_user_1` and `high_volume_user_2` requests include `Authorization: Basic ...` header
- `low_volume_user_1`, `low_volume_user_2`, etc. requests do NOT include the `Authorization` header
- All requests include the `X-Shared-Secret` header

### Example 3: No HTTP Basic Auth (Backward Compatible)

Tests work perfectly without any HTTP Basic Auth credentials configured.

**In `.env.staging` (no HTTP Basic Auth credentials):**
```bash
# bc API Configuration
bc_API_BASE_URL=https://bc-api.staging.bc.net
bc_API_SHARED_SECRET=your-shared-secret

# No HTTP Basic Auth credentials configured
```

**Run the test:**
```bash
./scripts/run-test.sh bc-api link-perf-stress staging
```

**Result**: Test runs normally, requests include only the `X-Shared-Secret` header, no `Authorization` header is added.

### Example 4: Using Environment Variables from Shell

You can also provide credentials via shell environment variables without modifying .env files:

```bash
export HIGH_VOLUME_USER_1_USERNAME=alice@company.com
export HIGH_VOLUME_USER_1_PASSWORD=alice_secret_123

./scripts/run-test.sh bc-api link-perf-stress staging --duration=2m
```

The `run-test.sh` script prioritizes shell environment variables over .env file values.

## Advanced Examples

### Pre-Production Validation

Before deploying to production, run a comprehensive test suite:

```bash
#!/bin/bash
# Pre-production validation script

ENV="staging"  # Change to production after staging validates

echo "=== Pre-Production Load Test Suite ==="
echo "Environment: $ENV"
echo ""

# Test 1: Baseline Performance
echo "[1/4] Baseline Performance Test"
./scripts/run-test.sh bc-api soak $ENV --duration=5m --vus=10 --rps=20
sleep 60

# Test 2: Normal Load
echo "[2/4] Normal Load Test"
./scripts/run-test.sh bc-api soak $ENV --duration=10m --vus=50 --rps=100
sleep 60

# Test 3: Spike Test
echo "[3/4] Spike Test"
./scripts/run-test.sh bc-api spike $ENV --duration=5m --vus=25 --spike-vus=250
sleep 60

# Test 4: Extended Soak
echo "[4/4] Extended Soak Test"
./scripts/run-test.sh bc-api soak $ENV --duration=30m --vus=75 --rps=150

echo ""
echo "=== Test Suite Complete ==="
echo "Review results in Grafana: http://localhost:3000"
```

## Expected Output

When you run a test, you'll see output similar to:

```
Starting Load Test
==================================
API:         bc-api
Test Type:   soak
Environment: staging
Config:      /config/staging.json
Duration:    10m
VUs:         50
RPS:         100
==================================

Ensuring monitoring stack is running...
[+] Running 2/2
 ✔ Container load-test-influxdb  Started
 ✔ Container load-test-grafana   Started

Waiting for InfluxDB to be ready...

Running k6 test...

          /\      |‾‾| /‾‾/   /‾‾/
     /\  /  \     |  |/  /   /  /
    /  \/    \    |     (   /   ‾‾\
   /          \   |  |\  \ |  (‾)  |
  / __________ \  |__| \__\ \_____/ .io

  execution: local
     script: /tests/bc-api/soak-test.js
     output: InfluxDB (http://influxdb:8086)

...

==================================
Test Complete!

View detailed results in Grafana:
http://localhost:3000
==================================
```
