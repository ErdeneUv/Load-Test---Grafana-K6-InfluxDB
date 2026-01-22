# Link Performance Stress Test

This test stresses the `/api/reporting/link-performance` endpoint with realistic user distribution.

## Overview

The test simulates a mix of high-volume and low-volume users accessing the link performance API:
- **30% of requests** from high-volume users (by default)
- **70% of requests** from low-volume users (by default)

## User Configuration

Users are defined in `config/users.json`:

```json
{
  "highVolumeUsers": [
    { "userId": "user_id_here", "description": "...", "weight": 1 }
  ],
  "lowVolumeUsers": [
    { "userId": "user_id_here", "description": "...", "weight": 1 }
  ],
  "distribution": {
    "highVolumePercentage": 0.3,
    "lowVolumePercentage": 0.7
  }
}
```

### Configuring Real Users

1. **Edit `config/users.json`**:
   ```bash
   vim config/users.json
   ```

2. **Replace placeholder user IDs** with actual user IDs from your system

3. **Adjust distribution** if needed (must sum to 1.0)

4. **Add/remove users** as needed

## Running the Test

### Basic Usage

```bash
# Run with defaults (20 baseline VUs, 100 spike VUs, 10min spike duration)
./scripts/run-test.sh bc-api link-performance-stress staging --duration=10m --vus=20 --spike-vus=100
```

## Test Pattern

The stress test follows this pattern:

```
VUs
 │
 │     ┌──────────────── Stress Phase (configurable duration)
 │     │
 │   ┌─┘
 │   │
 │   │
 │ ──┘  └──
 │         └─
 │           └─
 └──────────────────────────────────── Time
   2m  3m  2m   duration   2m  2m
   
   Ramp  Hold  Spike  Stress  Recover  Down
```

1. **Ramp up** (2 min) - Gradually increase to baseline VUs
2. **Hold baseline** (3 min) - Maintain baseline load
3. **Spike** (2 min) - Rapidly increase to stress level
4. **Stress phase** (configurable) - Maintain high load
5. **Recover** (2 min) - Drop back to baseline
6. **Ramp down** (2 min) - Gradually decrease to 0

## Parameters

### Configuration Files

- **USERS_FILE** - User distribution config (default: `/config/users.json`)

## Metrics

The test tracks:

- **link_performance_duration_ms** - Response time for link performance endpoint
  - Threshold: p95 < 1000ms, p99 < 2000ms
- **http_req_failed** - Request failure rate
  - Threshold: < 5%
- **user_tier** tag - Allows filtering by high/low volume users in Grafana

## Viewing Results

### Grafana Dashboard

Open http://localhost:3000 and use these filters:

- **test_type**: `stress`
- **endpoint**: `link-performance`
- **user_tier**: `high` or `low`

### Key Metrics to Watch

1. **Response Time by User Tier**
   - Are high-volume users experiencing different latency than low-volume?
   - Does latency increase during stress phase?

2. **Error Rate**
   - Should stay < 5% throughout test
   - Watch for spikes during stress phase

3. **Throughput**
   - Requests per second should scale with VU count
   - Check if API has rate limiting

4. **Recovery**
   - Does performance return to baseline after stress?
   - Any lingering degradation?

## Interpreting Results

### ✅ Good Signs

- p95 latency stays < 1000ms throughout test
- Error rate stays < 1%
- Performance recovers quickly after stress phase
- Similar performance for high and low volume users

### ⚠️ Warning Signs

- Increasing latency during stress phase (potential bottleneck)
- Error rate > 5% (overload)
- Slow recovery after stress (resource exhaustion)
- High variance between user tiers (caching/database issues)

### 🚨 Critical Issues

- Error rate > 10%
- p95 > 2000ms
- No recovery after stress phase
- Complete service failure

## Troubleshooting

### High Error Rates

```bash
# Check API logs for errors
# Reduce load:
./scripts/run-test.sh bc-api link-performance-stress staging --vus=10 --spike-vus=25
```

### Slow Response Times

```bash
# Check database query performance
# Verify caching is working
# Look for N+1 query patterns
```

### Invalid User IDs

```bash
# Verify user IDs in config/users.json are valid
# Check API logs for 404s or invalid user errors
# Update users.json with actual user IDs
```

## Customization

### Adjusting User Distribution

Edit `config/users.json`:

```json
{
  "distribution": {
    "highVolumePercentage": 0.5,  // 50% high-volume
    "lowVolumePercentage": 0.5    // 50% low-volume
  }
}
```

### Testing Specific Users

Create a focused test by limiting the user list:

```json
{
  "highVolumeUsers": [
    { "userId": "specific_user_123", "description": "...", "weight": 1 }
  ],
  "lowVolumeUsers": []
}
```

Set distribution to 100% high-volume.

### Adding Query Parameters

Modify the test script to add additional query params:

```javascript
// In link-performance-stress.js
const url = `${baseUrl}${endpoint}?userId=${user.userId}&startDate=2024-01-01&endDate=2024-12-31`;
```
