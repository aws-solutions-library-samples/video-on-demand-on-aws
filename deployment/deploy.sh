#!/usr/bin/env bash
#
# Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
#
# deploy.sh - one-command deploy of the core VOD transcoding stack (source/core).
#
#   deployment/deploy.sh [--email E] [--stack S] [--region R] [--mode full|foundation] [--waf-web-acl-arn ARN]
#                        [--yes] [--dry-run] [--help]
#
# Reads .env the same way bin/vod.ts does (copy .env.example to
# .env and set EMAIL first), so a bare `deployment/deploy.sh` is enough for a normal
# deploy: installs dependencies (first run only), builds, then runs `cdk deploy`. An explicit
# --email/--stack/--region/--mode flag overrides the matching .env value.
#
# --mode picks the feature level (DEPLOYMENT_MODE): foundation = level 1 VOD Foundation, full = level 2 VOD on AWS
# (default). When the deploy switches an existing stack between them, it first refuses while executions are
# RUNNING or the trigger DLQ has messages (and, stepping down, while level 2+ settings are on or an Operator CMS from before v7.3 is deployed),
# then asks to confirm; --yes skips that question (for CI).
#
# --waf-web-acl-arn associates a CLOUDFRONT-scope WebACL (-c wafWebAclArn=ARN), overriding .env WAF_WEB_ACL_ARN.
# source/modules/waf/deploy.sh uses it for its core redeploy, so that redeploy gets this preflight and build too.
#
# Companion modules (level 4, for example the WAF or SSAI) deploy with their own deploy.sh.
# For the Operator CMS add-on (any level): source/cms/scripts/deploy-all.sh (see README).

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CDK_DIR="$ROOT_DIR/source/core"

source "$ROOT_DIR/deployment/lib/env.sh"
ENV_FILE="$(deploy_env_file "$ROOT_DIR")"

source "$ROOT_DIR/deployment/lib/levels.sh"

EMAIL_FLAG=""; STACK_FLAG=""; REGION_FLAG=""; MODE_FLAG=""; WAF_ARN_FLAG=""; DRY_RUN="false"; ASSUME_YES="false"
while [ $# -gt 0 ]; do
  case "$1" in
    --email)   EMAIL_FLAG="${2:?--email needs a value}"; shift ;;
    --stack)   STACK_FLAG="${2:?--stack needs a value}"; shift ;;
    --region)  REGION_FLAG="${2:?--region needs a value}"; shift ;;
    --mode)    MODE_FLAG="${2:?--mode needs a value}"; shift
               valid_mode "$MODE_FLAG" || die "--mode must be full or foundation (got: $MODE_FLAG)" ;;
    --waf-web-acl-arn) WAF_ARN_FLAG="${2:?--waf-web-acl-arn needs a value}"; shift
               [[ "$WAF_ARN_FLAG" == arn:aws*:wafv2:us-east-1:*:global/webacl/* ]] \
                 || die "--waf-web-acl-arn must be a CLOUDFRONT-scope WebACL ARN (arn:aws:wafv2:us-east-1:<account>:global/webacl/...)" ;;
    --yes|-y)  ASSUME_YES="true" ;;
    --dry-run) DRY_RUN="true" ;;
    --help|-h) sed -n '4,25p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
  shift
done

# ---- load the deploy config (repo-root .env; comment/whitespace-safe; does NOT `source` the file) ----
load_env_file "$ENV_FILE"

EMAIL="${EMAIL_FLAG:-${EMAIL:-}}"
STACK="${STACK_FLAG:-${STACK_NAME:-}}"
[ -n "$EMAIL" ] \
  || die "email is required — copy .env.example to .env and set EMAIL, or pass --email you@example.com"

REGION="${REGION_FLAG:-${AWS_REGION:-${AWS_DEFAULT_REGION:-}}}"
MODE="${MODE_FLAG:-${DEPLOYMENT_MODE:-full}}"
valid_mode "$MODE" || die "DEPLOYMENT_MODE must be full or foundation (got: $MODE)"

CDK_ARGS=(-c "email=$EMAIL")
[ -n "$STACK" ] && CDK_ARGS+=(-c "stackName=$STACK")
# Only passed when chosen by flag; otherwise the app reads DEPLOYMENT_MODE from .env itself.
[ -n "$MODE_FLAG" ] && CDK_ARGS+=(-c "deploymentMode=$MODE_FLAG")
[ -n "$WAF_ARN_FLAG" ] && CDK_ARGS+=(-c "wafWebAclArn=$WAF_ARN_FLAG")

# The stack SELECTOR the cdk CLI needs is the app's construct id ("VideoOnDemand", set in
# bin/vod.ts) - NOT the -c stackName context value above (that only renames the physical
# CloudFormation stack; the CLI still selects it by construct id). Passed explicitly so the command
# stays unambiguous.
echo "region: ${REGION:-<aws default>}"
echo "level: $(level_label "$MODE") (DEPLOYMENT_MODE=$MODE)"
echo "command: (npm ci && cd source/core && npm run build && npm run cdk -- deploy VideoOnDemand ${CDK_ARGS[*]} --require-approval never)"
if [ "$DRY_RUN" = "true" ]; then echo "[dry-run] no deploy performed."; exit 0; fi

if [ -n "$REGION" ]; then export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"; fi
DEPLOYMENT_MODE="$MODE"
mode_change_preflight "${STACK:-VideoOnDemand}" "$MODE" || exit 1
if [ -n "$MODE_CHANGE_FROM" ]; then
  echo "This deploy moves ${STACK:-VideoOnDemand} from $(level_label "$MODE_CHANGE_FROM") to $(level_label "$MODE_CHANGE_TO")."
  echo "Buckets, the job table, the CloudFront domain and existing playback URLs are kept; the workflow state machines change."
  if [ "$ASSUME_YES" != "true" ]; then
    [ -t 0 ] || die "a level change needs confirmation: re-run with --yes (preview first with: cd source/core && npm run cdk -- diff VideoOnDemand)"
    printf 'Continue? [y/N] '; read -r ans
    case "$ans" in [Yy]*) ;; *) die "cancelled" ;; esac
  fi
fi

(
  cd "$CDK_DIR"
  if [ -n "$REGION" ]; then export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"; fi
  ensure_workspace_deps "$ROOT_DIR"
  npm run build
  npm run cdk -- deploy VideoOnDemand "${CDK_ARGS[@]}" --require-approval never
)

echo "done. See the stack Outputs above (SourceBucket, DestinationBucket, CloudFrontDomainName, ...)."
