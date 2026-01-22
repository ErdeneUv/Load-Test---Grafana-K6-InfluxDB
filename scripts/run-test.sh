#!/usr/bin/env zsh

# Load Testing Helper Script
# Usage: ./scripts/run-test.sh <api-directory> <test-scenario> <environment> [options]
# Example: ./scripts/run-test.sh bc-api soak-test staging --duration=10m --vus=50

set -e

## @function load_env_files
## @description Resolves key/value pairs from overriding .env files and creates the global array resolved_env
## @param {string} env_name The environment name affix
load_env_files() {
  local env_name=${1:-""}
  ENV_COMPONENT=${env_name}

  if [ "${env_name}" != "" ]; then
    ENV_COMPONENT=".${ENV_COMPONENT}"
  fi

  # Define our priority order
  local env_files=(
      ".env"
      ".env${ENV_COMPONENT}"
      ".env${ENV_COMPONENT}.local"
  )

  # Track loaded variables to detect overrides (global so it can be accessed after function)
  declare -g -A resulting_vars
  # Track variables locked to their shell environment values
  declare -A env_locked_vars

  # Process each file in priority order
  for file in "${env_files[@]}"; do
      if [ -f "$file" ]; then
          echo "Loading dotenv $file..." 1>&2

          while read -r LINE; do
            CLEANED_LINE=$(echo "$LINE" | awk '{$1=$1};1' | tr -d '\r')

            # Skip comments and lines without '='
            if [[ $CLEANED_LINE == '#'* ]] || [[ $CLEANED_LINE != *'='* ]]; then
              continue
            fi

            key=${CLEANED_LINE%%=*}
            value=${CLEANED_LINE#*=}
            
            # Skip if this variable is locked to its shell environment value
            if [[ -n "${env_locked_vars[$key]}" ]]; then
              continue
            fi
            
            # If this is the first time seeing this variable, check shell environment
            if [[ -z "${resulting_vars[$key]+x}" ]]; then
              # Check if variable exists in shell environment (zsh uses (P) for indirection)
              if [[ -n "${(P)key}" ]]; then
                # Use shell environment value and lock it
                resulting_vars[$key]=${(P)key}
                env_locked_vars[$key]=1
                continue
              fi
            fi
            
            # Use .env file value (will override previous .env values if not locked)
            resulting_vars[$key]=$value

          done < "$file"
      fi
  done
}

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Default values
DURATION=""
VUS=""
RPS=""
SPIKE_VUS=""

# Print usage
usage() {
    echo "Usage: $0 <api-directory> <test-scenario> <environment> [options]"
    echo ""
    echo "Arguments:"
    echo "  api-directory    API directory under tests/ (bc-api, image-asset)"
    echo "  test-scenario    Test scenario filename without .js (soak-test, spike-test, link-performance-stress)"
    echo "  environment      Target environment (staging, production)"
    echo ""
    echo "Options:"
    echo "  --duration=<time>    Test duration (e.g., 10m, 1h)"
    echo "  --vus=<number>       Number of virtual users"
    echo "  --rps=<number>       Target requests per second (for soak tests)"
    echo "  --spike-vus=<number> Peak virtual users during spike (for spike tests)"
    echo ""
    echo "Examples:"
    echo "  $0 bc-api soak-test staging"
    echo "  $0 bc-api soak-test staging --duration=30m --vus=100 --rps=50"
    echo "  $0 image-asset spike-test production --duration=5m --vus=10 --spike-vus=100"
    echo "  $0 bc-api link-performance-stress staging --duration=5m --vus=50 --spike-vus=250"
    exit 1
}

# Check arguments
if [ $# -lt 3 ]; then
    usage
fi

API_DIR=$1
TEST_SCENARIO=$2
ENVIRONMENT=$3
shift 3

# Parse optional arguments
for arg in "$@"; do
    case $arg in
        --duration=*)
            DURATION="${arg#*=}"
            ;;
        --vus=*)
            VUS="${arg#*=}"
            ;;
        --rps=*)
            RPS="${arg#*=}"
            ;;
        --spike-vus=*)
            SPIKE_VUS="${arg#*=}"
            ;;
        *)
            echo -e "${RED}Unknown option: $arg${NC}"
            usage
            ;;
    esac
done


# Validate environment
if [[ "$ENVIRONMENT" != "staging" && "$ENVIRONMENT" != "production" ]]; then
    echo -e "${RED}Error: Invalid environment '$ENVIRONMENT'. Must be 'staging' or 'production'${NC}"
    exit 1
fi

# Build test file path
TEST_FILE="/tests/${API_DIR}/${TEST_SCENARIO}.js"

# Load environment variables from .env files
load_env_files "${ENVIRONMENT}"

# Check if test file exists locally
if [ ! -f "./tests/${API_DIR}/${TEST_SCENARIO}.js" ]; then
    echo -e "${RED}Error: Test file not found: ./tests/${API_DIR}/${TEST_SCENARIO}.js${NC}"
    exit 1
fi

echo -e "${GREEN}Starting Load Test${NC}"
echo "=================================="
echo "API:         $API_DIR"
echo "Test:        $TEST_SCENARIO"
echo "Environment: $ENVIRONMENT"
[ -n "$DURATION" ] && echo "Duration:    $DURATION"
[ -n "$VUS" ] && echo "VUs:         $VUS"
[ -n "$RPS" ] && echo "RPS:         $RPS"
[ -n "$SPIKE_VUS" ] && echo "Spike VUs:   $SPIKE_VUS"
echo "=================================="
echo ""

# Ensure InfluxDB and Grafana are running
echo -e "${YELLOW}Ensuring monitoring stack is running...${NC}"
docker-compose up -d influxdb grafana

# Wait for services to be healthy
echo -e "${YELLOW}Waiting for services to be healthy...${NC}"
until docker-compose ps influxdb | grep -q "(healthy)"; do
  echo -n "."
  sleep 2
done
echo " ✓ InfluxDB ready"

# Build environment variables for k6 from loaded .env files
K6_ENV_ARGS=()
for key in "${(@k)resulting_vars}"; do
  K6_ENV_ARGS+=(-e "${key}=${resulting_vars[$key]}")
done

# Add test parameters
[ -n "$DURATION" ] && K6_ENV_ARGS+=(-e "DURATION=$DURATION")
[ -n "$VUS" ] && K6_ENV_ARGS+=(-e "VUS=$VUS")
[ -n "$RPS" ] && K6_ENV_ARGS+=(-e "RPS=$RPS")
[ -n "$SPIKE_VUS" ] && K6_ENV_ARGS+=(-e "SPIKE_VUS=$SPIKE_VUS")

# Run the test
echo -e "${GREEN}Running k6 test...${NC}"
echo ""

docker-compose run --rm "${K6_ENV_ARGS[@]}" k6 run $TEST_FILE || true

# Display results location
echo ""
echo "=================================="
echo -e "${GREEN}Test Complete!${NC}"
echo ""
echo "View detailed results in Grafana:"
echo -e "${GREEN}http://localhost:3000${NC}"
echo "=================================="
