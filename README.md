# Load Testing Infrastructure

A K6-based load testing stack with InfluxDB and Grafana for visualizing request volume and response latency. This
infrastructure enables system reliability engineers to run low-volume soak and spike tests against APIs from their
laptops.

## Overview

This project provides a Docker Compose-based load testing environment that includes:
- **K6**: Modern load testing tool
- **InfluxDB**: Time-series database for storing test metrics
- **Grafana**: Visualization platform with pre-configured dashboards
- **Test Scripts**: Soak, spike, and stress tests for multiple APIs

## Prerequisites

- Docker (latest version)
- Docker Compose (latest version)

## Project Structure

```
load-testing/
├── docker-compose.yml              # Container orchestration
├── config/                         # Environment configurations
│   ├── link-perf-stress-users.json # Test-specific config options
│   └── ...
├── tests/                      # K6 test scripts organized by API
│   ├── bc-api/
│   │   ├── link-perf-stress.js # Stress test for link performance api endpoint 
│   │   ├── soak-test.js        # Sustained load test
│   │   └── spike-test.js       # Sudden traffic spike test
│   └── image-asset/
│       ├── soak-test.js
│       └── spike-test.js
├── grafana/
│   └── provisioning/          # Auto-configured datasources and dashboards for Grafana
│       ├── datasources/
│       └── dashboards/
├── scripts/
│   └─ run-test.sh              # Helper script for launching tests
└── README.md                   # This file
```

### 1. Configure For Environment-Specific Settings

Configuration is done through dotenv. The base dotenv file is included as .env with sensitive data left blank.
Use environment overrides to provide environment-specific values, including secrets.

```bash 
cp .env .env.staging
# Fill out values in .env.staging...
cp .env .env.production
# Fill out values in .env.production...
```

#### HTTP Basic Auth Credentials (Optional)

You can provide HTTP Basic Auth credentials for users through environment variables and a utility function. 

To use the utility function:

import addBasicAuthCredentials function from `tests/utils/auth.js`. Use the addBasicAuth function, passing in a 
Javscript object containing the current headers to modify as well as the userId of the user to add credentials.

Credentials use a convention-based naming scheme, mapping a `userId` value to a username and password combination
to environment variables to examine. To form the environment variable names, replace spaces with underscores and
capitalize the words; append either _USERNAME or _PASSWORD to the end of the resulting string.

- `userId: "high_volume_user_1"` → `HIGH_VOLUME_USER_1_USERNAME` and `HIGH_VOLUME_USER_1_PASSWORD`
- `userId: "api_user"` → `API_USER_USERNAME` and `API_USER_PASSWORD`

**Example Configuration:**

In your `.env.staging` file and '.env.production' files:
```bash
# Credentials for high_volume_user_1
HIGH_VOLUME_USER_1_USERNAME=alice@example.com
HIGH_VOLUME_USER_1_PASSWORD=secure_password_123_for_env

# Credentials for high_volume_user_2
HIGH_VOLUME_USER_2_USERNAME=bob@example.com
HIGH_VOLUME_USER_2_PASSWORD=another_secure_pass_for_env

# Credentials for low_volume_user_1
LOW_VOLUME_USER_1_USERNAME=charlie@example.com
LOW_VOLUME_USER_1_PASSWORD=yet_another_pass_for_env
```

### 2. Start the Monitoring Stack

```bash
docker-compose up -d influxdb grafana
```

Wait a few seconds for the services to initialize.

### 3. Run The Test

```bash
./scripts/run-test.sh bc-api soak staging
```

### 4. View Results

Open your browser to [http://localhost:3000](http://localhost:3000)

The Grafana dashboard will automatically load with panels showing:
- Request rate (RPS)
- Response time percentiles (p50, p95, p99)
- Error rate
- Active virtual users
- Response time by endpoint


## Running Tests

### Using the Launcher Script

The `run-test.sh` script simplifies test execution.
There are three mandatory parameters:
- **API**: Name of the API to test. In practice this looks for the test file in the named directory under `tests/`
- **TEST_FILE**: The file containing the K6 test parameters to run
- **ENVIRONMENT**: Name of the .env file chain to load to configure the test

Scripts can enable command line parameters to customize test volume and duration as well as set VU and RPS targets.

```bash
# Basic soak test
./scripts/run-test.sh <api> soak <environment>

# Soak test with custom parameters
./scripts/run-test.sh <api> soak <environment> --duration=30m --vus=100 --rps=50

# Spike test
./scripts/run-test.sh <api> spike <environment> --duration=5m --vus=10 --spike-vus=100
```

## Test Parameters

### Common Parameters

- **DURATION**: Test duration (e.g., `10m`, `1h`, `30s`)
  - Soak test default: `10m`
  - Spike test default: `5m`

- **VUS**: Number of Virtual Users (concurrent users)
  - Default: `10`
  - Recommended range: 10-500 for low-volume tests

- **RPS**: Target Requests Per Second (soak tests only)
  - Default: `50`
  - The test will distribute requests across VUs to achieve this rate

- **SPIKE_VUS**: Peak Virtual Users during spike (spike tests only)
  - Default: `10x VUS`
  - Simulates sudden traffic surge

### Test Types

#### Soak Test
Sustained load over an extended period to:
- Identify memory leaks
- Verify system stability under normal load
- Check for resource exhaustion

**Pattern**:
1. Ramp up to target VUs (2 minutes)
2. Maintain constant load (configurable duration)
3. Ramp down (2 minutes)

#### Spike Test
Sudden traffic increase to:
- Test auto-scaling capabilities
- Identify breaking points
- Verify graceful degradation

**Pattern**:
1. Ramp up to baseline (1 minute)
2. Maintain baseline (2 minutes)
3. Spike to high load (30 seconds)
4. Maintain spike (configurable duration)
5. Drop to baseline (30 seconds)
6. Recover at baseline (2 minutes)
7. Ramp down (1 minute)

## Viewing Results

### Grafana Dashboard

Access: [http://localhost:3000](http://localhost:3000)

The dashboard includes:

1. **Virtual Users**: Active VU count over time
2. **Request Rate (RPS)**: Requests per second by endpoint
3. **Response Time (Percentiles)**: p50, p95, p99 latency
4. **Error Rate**: Percentage of failed requests
5. **Response Time by Endpoint**: Average latency per endpoint
6. **Summary Stats**: Total requests, avg duration, failure rate, peak VUs

### Interpreting Results

- **p50 (median)**: 50% of requests complete faster than this
- **p95**: 95% of requests complete faster than this (key SLA metric)
- **p99**: 99% of requests complete faster than this (tail latency)

**Healthy System Indicators**:
- Error rate < 1%
- p95 response time within SLA
- Stable memory/CPU during soak test
- Graceful degradation during spike

## Adding New Tests

### Step 1: (Optional) Create Test Directory

If the test target does not fall under an existing API, create a new directory under `tests/` for it:
```bash
mkdir tests/your-new-api
```

### Step 2: Create Test Scripts

Copy an existing test as a template:

```bash
cp tests/image-asset/soak-test.js tests/your-new-api/soak-test.js
cp tests/image-asset/spike-test.js tests/your-new-api/spike-test.js
```

### Step 3: Customize Test Scripts

Update the test scripts to:
1. Reference the correct API name in config loading
2. Test your specific endpoints
3. Adjust thresholds based on your SLAs
4. Use environment variables to accept configuration and parameters

**Example**:
```javascript
// Load API configuration
const apiConfig = config.apis['your-new-api'];
const baseUrl = apiConfig.baseUrl;
const endpoints = apiConfig.endpoints;

// Test your endpoints
const response = http.get(`${baseUrl}${endpoints.endpoint1}`, {
  headers: headers,
  tags: { endpoint: 'endpoint1', name: 'GET /api/endpoint1' },
});
```

## Troubleshooting

### Containers Won't Start

```bash
# Check container logs
docker-compose logs influxdb
docker-compose logs grafana
docker-compose logs k6

# Restart services
docker-compose down
docker-compose up -d influxdb grafana
```

### Grafana Shows No Data

1. Verify InfluxDB is receiving data:
   ```bash
   docker-compose exec influxdb influx -execute 'SHOW DATABASES'
   ```
   You should see a `k6` database.

2. Check that k6 is outputting to InfluxDB:
   ```bash
   docker-compose logs k6 | grep influxdb
   ```

3. Refresh the Grafana dashboard or adjust the time range

### Tests Fail to Connect to APIs

1. Verify the URLs in your config files are correct
2. Check that your authentication header/secret is valid
3. Test connectivity from your machine:
   ```bash
   curl -H "X-Shared-Secret: your-secret" https://your-api.com/endpoint
   ```

### Reset Everything

To start fresh:
```bash
# Stop all containers
docker-compose down -v

# Remove data volumes
rm -rf influxdb-data/ grafana-data/

# Restart
docker-compose up -d influxdb grafana
```

## Best Practices

1. **Start Small**: Begin with low VU counts and short durations
2. **Gradual Increase**: Incrementally increase load to find breaking points
3. **Monitor Targets**: Watch your API's metrics during tests
4. **Off-Peak Testing**: Run production tests during low-traffic periods
5. **Coordinate**: Inform your team before running production load tests
6. **Document Results**: Save Grafana dashboard screenshots for comparison
7. **Version Control**: Commit configuration changes (except secrets!)

## Additional Resources

- [EXAMPLES.md](EXAMPLES.md) - Practical usage examples and scenarios
- [HTTP_BASIC_AUTH_QUICKSTART.md](HTTP_BASIC_AUTH_QUICKSTART.md) - Quick start guide for HTTP Basic Auth
- [docs/APPLYING_HTTP_BASIC_AUTH.md](docs/APPLYING_HTTP_BASIC_AUTH.md) - How to apply HTTP Basic Auth to different test scenarios
- [K6 Documentation](https://k6.io/docs/) - Official K6 documentation
- [InfluxDB Documentation](https://docs.influxdata.com/influxdb/v1.8/) - InfluxDB reference
- [Grafana Documentation](https://grafana.com/docs/) - Grafana guides
