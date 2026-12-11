#!/usr/bin/env bash
#
# Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
#
# deploy.sh - two-step deploy of the streaming-media WAF module, configured from the repo-root .env.
#
#   source/modules/waf/deploy.sh [--email E] [--stack S] [--region R] [--yes] [--waf-only] [--arn-file F]
#                                [--dry-run] [--help]
#
# A CLOUDFRONT-scope WAFv2 WebACL can only live in us-east-1, so it is a SEPARATE stack
# (StreamingMediaWaf, or <stack>-waf). The core VOD stack associates it via `wafWebAclArn`. We do NOT
# use a CDK cross-region reference (it would inject a Lambda-backed custom resource into the core
# stack and break its 0-Lambda invariant), so association is a two-step deploy:
#   1. deploy this module's stack (us-east-1) and capture its WebAclArn output;
#   2. redeploy the core VOD stack (in --region) through deployment/deploy.sh --waf-web-acl-arn <that ARN>,
#      so the core redeploy gets the same build and level preflight as any other core deploy (--yes is
#      passed on to it).
#
# --waf-only stops after step 1 (scripts/deploy-wizard.sh uses it, then deploys the core stack itself);
# --arn-file F also writes the WebACL ARN to F.
#
# Configure WAF_ALLOWED_COUNTRIES and/or WAF_ALLOWED_IPS in .env. Re-run after changing them, and add
# the printed WAF_WEB_ACL_ARN to .env so later core deploys keep the association.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
MODULE_DIR="$ROOT_DIR/source/modules/waf"

source "$ROOT_DIR/deployment/lib/env.sh"
load_env_file "$(deploy_env_file "$ROOT_DIR")"

DRY_RUN="false"; WAF_ONLY="false"; ASSUME_YES="false"; ARN_FILE=""
EMAIL_FLAG=""; STACK_FLAG=""; REGION_FLAG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)  DRY_RUN="true" ;;
    --waf-only) WAF_ONLY="true" ;;
    --yes|-y)   ASSUME_YES="true" ;;
    --arn-file) ARN_FILE="${2:?--arn-file needs a path}"; shift ;;
    --email)    EMAIL_FLAG="${2:?--email needs a value}"; shift ;;
    --stack)    STACK_FLAG="${2:?--stack needs a value}"; shift ;;
    --region)   REGION_FLAG="${2:?--region needs a value}"; shift ;;
    --help|-h)  sed -n '6,24p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
  shift
done

EMAIL="${EMAIL_FLAG:-${EMAIL:-}}"
STACK="${STACK_FLAG:-${STACK_NAME:-}}"
[ "$WAF_ONLY" = "true" ] || [ -n "$EMAIL" ] \
  || die "email is required — set EMAIL in .env (or pass --email you@example.com)"
[ -n "${WAF_ALLOWED_COUNTRIES:-}" ] || [ -n "${WAF_ALLOWED_IPS:-}" ] \
  || die "set at least one of WAF_ALLOWED_COUNTRIES / WAF_ALLOWED_IPS in .env (an empty WebACL blocks all traffic)."

WAF_CTX=()
[ -n "$STACK" ]                     && WAF_CTX+=(-c "stackName=$STACK")
[ -n "${WAF_ALLOWED_COUNTRIES:-}" ] && WAF_CTX+=(-c "wafAllowedCountries=$WAF_ALLOWED_COUNTRIES")
[ -n "${WAF_ALLOWED_IPS:-}" ]       && WAF_CTX+=(-c "wafAllowedIps=$WAF_ALLOWED_IPS")

# Step 2 is deployment/deploy.sh; pass on only what was given here, so it reads the rest from .env itself.
CORE_ARGS=()
[ -n "$EMAIL_FLAG" ]  && CORE_ARGS+=(--email "$EMAIL_FLAG")
[ -n "$STACK_FLAG" ]  && CORE_ARGS+=(--stack "$STACK_FLAG")
[ -n "$REGION_FLAG" ] && CORE_ARGS+=(--region "$REGION_FLAG")
[ "$ASSUME_YES" = "true" ] && CORE_ARGS+=(--yes)

OUTPUTS_FILE="$(mktemp -t vod-waf-outputs.XXXXXX)"
trap 'rm -f "$OUTPUTS_FILE"' EXIT

echo "step 1/2: deploy the WAF module stack (us-east-1)"
echo "command: (cd source/modules/waf && npm run cdk -- deploy --all ${WAF_CTX[*]:-} --outputs-file <tmp> --require-approval never)"
if [ "$WAF_ONLY" = "true" ]; then
  echo "step 2/2: skipped (--waf-only)"
else
  echo "step 2/2: redeploy the core VOD stack with the WebACL associated"
  echo "command: deployment/deploy.sh ${CORE_ARGS[*]:+${CORE_ARGS[*]} }--waf-web-acl-arn <WebAclArn>"
fi
if [ "$DRY_RUN" = "true" ]; then echo "[dry-run] no deploy performed."; exit 0; fi

ensure_workspace_deps "$ROOT_DIR"
( cd "$MODULE_DIR" && npm run cdk -- deploy --all "${WAF_CTX[@]}" --outputs-file "$OUTPUTS_FILE" --require-approval never )

# The outputs file is a flat {"StackName": {"OutputKey": "OutputValue", ...}} map, so a plain grep/sed
# pull avoids adding a python3/jq dependency for one string.
WEB_ACL_ARN="$(grep -o '"WebAclArn"[[:space:]]*:[[:space:]]*"[^"]*"' "$OUTPUTS_FILE" | head -1 | sed -E 's/.*:[[:space:]]*"([^"]*)"$/\1/')"
[ -n "$WEB_ACL_ARN" ] || die "could not read WebAclArn from the WAF stack outputs."
echo "WebAclArn: $WEB_ACL_ARN"
[ -z "$ARN_FILE" ] || printf '%s\n' "$WEB_ACL_ARN" > "$ARN_FILE"

if [ "$WAF_ONLY" != "true" ]; then
  echo "step 2/2: redeploy the core VOD stack with the WebACL associated"
  "$ROOT_DIR/deployment/deploy.sh" ${CORE_ARGS[@]+"${CORE_ARGS[@]}"} --waf-web-acl-arn "$WEB_ACL_ARN"
  echo "done. The distribution now enforces the streaming-media WebACL (default BLOCK; allow by IP or country)."
fi
echo "Add this line to .env so later core deploys keep the association:"
echo "  WAF_WEB_ACL_ARN=$WEB_ACL_ARN"
