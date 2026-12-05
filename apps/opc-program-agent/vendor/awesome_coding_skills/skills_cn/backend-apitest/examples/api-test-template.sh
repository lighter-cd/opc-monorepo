#!/usr/bin/env bash
# =============================================================================
# {{name}}_test.sh — {{description}} for {{PROJECT_NAME}}
# =============================================================================
source "$(dirname "$0")/helpers.sh"

BASE_URL="${BASE_URL:-http://localhost:${NGINX_PORT:-8080}}"

echo ""
echo "============================================"
echo " {{description}} — {{PROJECT_NAME}}"
echo "============================================"
echo ""

# ---- Test 1: ... ----
echo "--- Test 1: ... ---"
do_curl GET "${BASE_URL}/..."
assert_status "200" "..."

# ---- Test 2: ... ----
echo ""
echo "--- Test 2: ... ---"
do_curl POST "${BASE_URL}/..." \
    -H "Content-Type: application/json" \
    -d '{"key":"value"}'
assert_status "201" "..."
assert_json_field "id" "1" "..."

print_summary
