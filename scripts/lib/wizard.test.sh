#!/usr/bin/env bash
#
# Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
#
# Smoke test for scripts/lib/wizard.sh and scripts/configure.sh, driven through the numbered (plain) menus
# with piped answers. Runs configure.sh from a temporary copy of the public tree (no extensions or modules)
# with a stub `aws`, so it touches no AWS account. Usage: scripts/lib/wizard.test.sh

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d -t vod-wizard-test.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
FAILS=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

echo "wizard library"
if (
  set -euo pipefail
  # shellcheck source=SCRIPTDIR/wizard.sh
  source "$REPO/scripts/lib/wizard.sh"
  ENV_FILE="$TMP/lib.env"
  printf '# Header\n# What A is.\nA=1\n# What B is.\n# B=\nC=3\n' > "$ENV_FILE"
  orig=$(cat "$ENV_FILE")
  write_env A 1 >/dev/null
  [[ "$(cat "$ENV_FILE")" == "$orig" ]] || { echo "unchanged write rewrote the file"; exit 1; }
  (( ${#CHANGED[@]} == 0 )) || { echo "unchanged write recorded a change"; exit 1; }
  write_env B two >/dev/null
  [[ "$(sed -n 5p "$ENV_FILE")" == "B=two" ]] || { echo "placeholder not un-commented in place"; exit 1; }
  write_env A "" >/dev/null
  grep -q '^A=' "$ENV_FILE" && { echo "clear left an active line"; exit 1; }
  grep -q '^# A=$' "$ENV_FILE" || { echo "clear did not comment the key out"; exit 1; }
  write_env D 'x\y&z' >/dev/null
  [[ "$(env_get D)" == 'x\y&z' ]] || { echo "special characters mangled"; exit 1; }
  v_email ops@test.dev >/dev/null && ! v_email you@example.com >/dev/null || { echo "v_email"; exit 1; }
  v_stack_name VideoOnDemand >/dev/null && v_stack_name Vod >/dev/null && ! v_stack_name vo >/dev/null \
    && ! v_stack_name "a$(printf 'b%.0s' {1..67})" >/dev/null && ! v_stack_name 1vod >/dev/null || { echo "v_stack_name"; exit 1; }
  v_cidr_list "203.0.113.0/24, 10.0.0.1/32" >/dev/null && ! v_cidr_list "300.1.1.1/24" >/dev/null || { echo "v_cidr_list"; exit 1; }
  v_country_list "us,CA" >/dev/null && ! v_country_list "USA" >/dev/null || { echo "v_country_list"; exit 1; }
  v_waf_arn "arn:aws:wafv2:us-east-1:123456789012:global/webacl/a/b" >/dev/null && ! v_waf_arn "arn:aws:wafv2:eu-west-1:123456789012:regional/webacl/a/b" >/dev/null || { echo "v_waf_arn"; exit 1; }
  v_cors_origins "*,http://localhost:5174" >/dev/null && ! v_cors_origins "https://a.com/path" >/dev/null || { echo "v_cors_origins"; exit 1; }
); then pass "write_env edits in place, clears, no-ops; validators"; else fail "write_env / validators"; fi

# A copy of the public tree: configure.sh + the library + .env.example only.
ROOT="$TMP/tree"; mkdir -p "$ROOT/scripts/lib" "$TMP/bin"
cp "$REPO/scripts/configure.sh" "$ROOT/scripts/"; cp "$REPO/scripts/lib/wizard.sh" "$ROOT/scripts/lib/"
cp "$REPO/.env.example" "$ROOT/"
# Stub aws: `sts get-caller-identity` succeeds unless STUB_NO_CREDS=1; everything else fails (no Region config).
cat > "$TMP/bin/aws" <<'STUB'
#!/bin/sh
if [ "$1" = sts ] && [ -z "$STUB_NO_CREDS" ]; then printf '123456789012\tarn:aws:sts::123456789012:assumed-role/Deployer/test\n'; exit 0; fi
exit 255
STUB
chmod +x "$TMP/bin/aws"
# run_configure: configure.sh in plain mode, killed by SIGALRM (exit 142) if it hangs (macOS has no `timeout`).
run_configure() {
  env -u AWS_REGION -u AWS_DEFAULT_REGION -u VOD_ENV_FILE PATH="$TMP/bin:$PATH" VOD_WIZARD_PLAIN=1 \
    perl -e 'alarm shift; exec @ARGV' 20 bash "$ROOT/scripts/configure.sh"
}

echo "configure.sh"
# First run (level 2). Stage 1: banner, level (Enter keeps full), placeholder email rejected, bad email, real
# email, stack, Region. Operator CMS add-on stage: CMS=yes. Stage 3: SNS, archive, thumbnails, upload-suffix allowlist, retention (bad then
# 30). Stage 4: price class 2, access 3 (existing WebACL), bad ARN then a valid one, geo us,ca, CORS no.
# Stage 5: four feature flags (captions on). Review: 3 = exit.
ARN="arn:aws:wafv2:us-east-1:123456789012:global/webacl/a/b"
FIRST=$'\n\nyou@example.com\nnot-an-email\nops@test.dev\n\n\ny\n\n\n\n\nabc\n30\n2\n3\nbad-arn\n'"$ARN"$'\nus,ca\n\n\n\ny\n\n3\n'
out=$(printf '%s' "$FIRST" | run_configure 2>&1) || { fail "first run exited non-zero"; printf '%s\n' "$out" | tail -20; }
E="$ROOT/.env"
check "placeholder email rejected"        "grep -q \"example address\" <<<\"\$out\""
check "example placeholder not warned"    "! grep -q \"The saved EMAIL\" <<<\"\$out\""
check "EMAIL saved in place"              "grep -q '^EMAIL=ops@test.dev$' '$E' && [[ \$(grep -n '^EMAIL=' '$E' | cut -d: -f1) -lt 15 ]]"
check "level defaults to full (level 2)"  "grep -q '^DEPLOYMENT_MODE=full$' '$E' && grep -q 'level 2, VOD on AWS' <<<\"\$out\""
check "Region defaults to us-east-1"      "grep -q '^AWS_REGION=us-east-1$' '$E'"
check "retention re-prompts, then saved"  "grep -q 'positive whole number' <<<\"\$out\" && grep -q '^DESTINATION_RETENTION_DAYS=30$' '$E'"
check "thumbnails asked at level 2 (ON)"  "grep -q 'on by default at level 2' <<<\"\$out\" && grep -q '^THUMBNAILS_PROFILE=ON$' '$E'"
check "upload-suffix allowlist OFF"       "grep -q '^UPLOAD_SUFFIX_ALLOWLIST=OFF$' '$E'"
check "price class picked from menu"      "grep -q '^PRICE_CLASS=PriceClass_200$' '$E'"
check "bad WAF ARN rejected, valid saved" "grep -q 'WebACL ARN (arn' <<<\"\$out\" && grep -q '^WAF_WEB_ACL_ARN=$ARN$' '$E'"
check "geo codes normalised"              "grep -q '^GEO_RESTRICTION=US,CA$' '$E'"
check "captions ON, others unchanged"     "grep -q '^CAPTIONS_PROFILE=ON$' '$E' && grep -q '^PACKAGING_PROFILE=OFF$' '$E'"
check "no blank KEY= lines written"       "! grep -qE '^[A-Z_]+=$' '$E'"
check "ENABLE_SQS not asked"              "! grep -q 'SQS queue' <<<\"\$out\""
check "CMS choice saved"                  "grep -q '^DEPLOY_CMS=true$' '$E'"
check "level 2 runs 6 stages (CMS own)"   "grep -q '6/6' <<<\"\$out\" && grep -q 'Operator CMS add-on (works at any level)' <<<\"\$out\""
check "AWS account checked first"         "grep -q 'AWS account 123456789012' <<<\"\$out\""
check "review shows the level first"      "grep -q 'DEPLOYMENT_MODE .*full (level 2, VOD on AWS)' <<<\"\$out\""
cp "$E" "$TMP/after-first.env" 2>/dev/null || true

# Re-run pressing Enter everywhere: 5 in Basics (banner, level, email, stack, Region), 1 CMS, 5 in stage 3, 5 in
# stage 4 (price, access, ARN, geo, CORS), 4 feature flags, then 3 = exit.
RERUN=$'\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n3\n'
out=$(printf '%s' "$RERUN" | run_configure 2>&1) || { fail "re-run exited non-zero"; printf '%s\n' "$out" | tail -20; }
check "Enter-only re-run leaves .env byte-identical" "cmp -s '$E' '$TMP/after-first.env'"
check "re-run reports no changes"         "grep -q 'No changes' <<<\"\$out\""
check "prompts show the current value"    "grep -q 'current: ops@test.dev' <<<\"\$out\" && grep -q '(current)' <<<\"\$out\""

# "-" clears an optional value: retention cleared on stage 3.
CLEAR=$'\n\n\n\n\n\n\n\n\n\n-\n\n\n\n\n\n\n\n\n\n3\n'
out=$(printf '%s' "$CLEAR" | run_configure 2>&1) || { fail "clear run exited non-zero"; printf '%s\n' "$out" | tail -20; }
check "'-' clears an optional value"      "! grep -q '^DESTINATION_RETENTION_DAYS=' '$E' && grep -q 'DESTINATION_RETENTION_DAYS .*30.* → (unset)' <<<\"\$out\""

# Step down to level 1 on the same .env: level 1 = foundation, then Enter through Basics (email, stack, Region),
# the CMS add-on (keeps the saved true), stage 3 (SNS, retention), stage 4 (price, access, ARN, geo, CORS), then
# 3 = exit. Level 2+ keys go back to their defaults and the feature flag and extension questions are not asked;
# the Operator CMS is an add-on, so it is still asked and the saved choice is kept.
FOUND=$'\n1\n\n\n\n\n\n\n\n\n\n\n\n3\n'
out=$(printf '%s' "$FOUND" | run_configure 2>&1) || { fail "level 1 run exited non-zero"; printf '%s\n' "$out" | tail -20; }
check "level 1 saved"                     "grep -q '^DEPLOYMENT_MODE=foundation$' '$E'"
check "level 1 resets level 2+ keys"      "grep -q '^CAPTIONS_PROFILE=OFF$' '$E' && ! grep -q '^THUMBNAILS_PROFILE=' '$E' && grep -q '^ARCHIVE_SOURCE=NONE$' '$E' && grep -q '^ENABLE_SQS=false$' '$E' && ! grep -q '^UPLOAD_SUFFIX_ALLOWLIST=' '$E'"
check "level 1 keeps the CMS add-on"      "grep -q '^DEPLOY_CMS=true$' '$E' && grep -q 'Also deploy the Operator CMS' <<<\"\$out\""
check "level 1 skips flags and thumbs"    "! grep -q 'Feature flags, level 3' <<<\"\$out\" && ! grep -q 'Poster + thumbnails' <<<\"\$out\""
check "level 1 runs 5 stages"             "grep -q '5/5' <<<\"\$out\" && ! grep -q '6/6' <<<\"\$out\""
check "level 1 keeps delivery settings"   "grep -q '^WAF_WEB_ACL_ARN=$ARN$' '$E' && grep -q '^PRICE_CLASS=PriceClass_200$' '$E'"
check "level 1 review omits level 2 keys" "grep -q 'foundation (level 1, VOD Foundation)' <<<\"\$out\" && ! grep -q 'PACKAGING_PROFILE' <<<\"\$out\""
check "level 1 review shows DEPLOY_CMS"   "grep -qE 'DEPLOY_CMS +true' <<<\"\$out\""

# A fresh level 1 + CMS .env: banner, level 1, email, stack, Region, CMS=yes, then Enter through SNS, retention,
# price, access (public: no ARN or geo question) and CORS, then 2 = show the manual deploy commands.
rm -f "$E"
FRESH1=$'\n1\nops@test.dev\n\n\ny\n\n\n\n\n\n2\n'
out=$(printf '%s' "$FRESH1" | run_configure 2>&1) || { fail "fresh level 1 + CMS run exited non-zero"; printf '%s\n' "$out" | tail -20; }
check "fresh level 1 + CMS saved"         "grep -q '^DEPLOYMENT_MODE=foundation$' '$E' && grep -q '^DEPLOY_CMS=true$' '$E'"
check "fresh level 1 manual steps list CMS" "grep -q 'source/cms/scripts/deploy-all.sh' <<<\"\$out\""

# Closed stdin aborts instead of looping.
rm -f "$E"
# No credentials: sign-in instructions, then 3 = quit (non-zero, before any question).
if out=$(printf '\n3\n' | STUB_NO_CREDS=1 run_configure 2>&1); then fail "no-creds quit should exit non-zero"; fi
check "no creds: sign-in help, then quit"  "grep -q 'aws login' <<<\"\$out\" && grep -q 'cdk-hnb659fds' <<<\"\$out\" && ! grep -q 'Notification email' <<<\"\$out\""
if printf '\n' | run_configure >/dev/null 2>&1; then fail "closed stdin should fail"
else rc=$?; check "closed stdin aborts (no hang)" "[[ $rc -ne 142 ]]"; fi

echo "deployment/lib/levels.sh"
# Stub aws for the level helpers: STUB_OUTPUTS = the stack's output keys (unset: no stack), STUB_CMS=1 = the
# <stack>-cms stack exists (STUB_CMS_OLD=1: a pre-7.3 CMS whose template references OrchestratorStateMachineArn), STUB_RUNNING = running executions, STUB_DLQ_MSGS = trigger DLQ messages.
mkdir -p "$TMP/bin2"
cat > "$TMP/bin2/aws" <<'STUB'
#!/bin/sh
stack=""; prev=""; query=""
for a in "$@"; do
  [ "$prev" = --stack-name ] && stack="$a"
  [ "$prev" = --query ] && query="$a"
  prev="$a"
done
case "$1 $2" in
  "cloudformation describe-stacks")
    case "$stack" in *-cms) [ -n "$STUB_CMS" ] && exit 0; exit 255 ;; esac
    [ -n "$STUB_OUTPUTS" ] || exit 255
    case "$query" in
      *"Outputs[].OutputKey"*) printf '%s\n' "$STUB_OUTPUTS" ;;
      *) printf 'arn:aws:states:us-east-1:123456789012:stateMachine:Vod-x\n' ;;
    esac ;;
  "cloudformation get-template")
    case "$stack" in *-cms) [ -n "$STUB_CMS" ] || exit 255 ;; *) exit 255 ;; esac
    if [ -n "$STUB_CMS_OLD" ]; then printf '{"Parameters":{"SsmParameterValueVideoOnDemandOrchestratorStateMachineArn":{"Default":"/Vod/OrchestratorStateMachineArn"}}}\n'
    else printf '{"Resources":{}}\n'; fi ;;
  "stepfunctions list-executions") printf '%s\n' "${STUB_RUNNING:-0}" ;;
  "cloudformation describe-stack-resources") printf 'https://sqs.us-east-1.amazonaws.com/123456789012/dlq\n' ;;
  "sqs get-queue-attributes") printf '%s\n' "${STUB_DLQ_MSGS:-0}" ;;
  *) exit 255 ;;
esac
STUB
chmod +x "$TMP/bin2/aws"
levels() { env PATH="$TMP/bin2:$PATH" bash -c 'set -euo pipefail; source "$1/deployment/lib/levels.sh"; shift; eval "$*"' _ "$REPO" "$@"; }
FULL_OUT=$'SourceBucket\tOrchestratorStateMachineArn\tDynamoDBTable'
FOUND_OUT=$'SourceBucket\tTranscodeStateMachineArn\tDynamoDBTable'
check "deployed_mode: full"               "[[ \$(STUB_OUTPUTS='$FULL_OUT' levels 'deployed_mode Vod') == full ]]"
check "deployed_mode: foundation"         "[[ \$(STUB_OUTPUTS='$FOUND_OUT' levels 'deployed_mode Vod') == foundation ]]"
check "deployed_mode: no stack"           "[[ -z \$(levels 'deployed_mode Vod') ]]"
check "preflight: no stack is fine"       "levels 'mode_change_preflight Vod foundation' 2>/dev/null"
check "preflight: same mode is fine"      "STUB_OUTPUTS='$FULL_OUT' levels 'mode_change_preflight Vod full; [[ -z \$MODE_CHANGE_FROM ]]' 2>/dev/null"
check "preflight: step up allowed"        "[[ \$(STUB_OUTPUTS='$FOUND_OUT' levels 'mode_change_preflight Vod full; echo \$MODE_CHANGE_FROM-\$MODE_CHANGE_TO') == foundation-full ]]"
check "preflight: RUNNING blocks"         "! STUB_OUTPUTS='$FOUND_OUT' STUB_RUNNING=1 levels 'mode_change_preflight Vod full' 2>/dev/null"
check "preflight: DLQ messages block"     "! STUB_OUTPUTS='$FOUND_OUT' STUB_DLQ_MSGS=3 levels 'mode_change_preflight Vod full' 2>/dev/null"
check "preflight: step down with a CMS allowed" "[[ \$(STUB_OUTPUTS='$FULL_OUT' STUB_CMS=1 THUMBNAILS_PROFILE=OFF DEPLOY_CMS=true levels 'mode_change_preflight Vod foundation; echo \$MODE_CHANGE_TO') == foundation ]]"
check "preflight: step down with a pre-7.3 CMS blocked" "{ STUB_OUTPUTS='$FULL_OUT' STUB_CMS=1 STUB_CMS_OLD=1 THUMBNAILS_PROFILE=OFF levels 'mode_change_preflight Vod foundation' 2>&1 && exit 1 || true; } | grep -q 'predates v7.3'"
check "DEPLOY_CMS is not a level 2 setting" "[[ -z \$(DEPLOY_CMS=true THUMBNAILS_PROFILE=OFF levels 'level2_settings_on') ]]"
check "preflight: step down, flags on"    "! STUB_OUTPUTS='$FULL_OUT' CAPTIONS_PROFILE=ON levels 'mode_change_preflight Vod foundation' 2>/dev/null"
check "preflight: clean step down"        "[[ \$(STUB_OUTPUTS='$FULL_OUT' THUMBNAILS_PROFILE=OFF levels 'mode_change_preflight Vod foundation; echo \$MODE_CHANGE_TO') == foundation ]]"
check "preflight: suffix allowlist OFF blocks step down" "! STUB_OUTPUTS='$FULL_OUT' THUMBNAILS_PROFILE=OFF UPLOAD_SUFFIX_ALLOWLIST=OFF levels 'mode_change_preflight Vod foundation' >/dev/null 2>&1"
check "preflight: suffix allowlist ON allows step down" "[[ \$(STUB_OUTPUTS='$FULL_OUT' THUMBNAILS_PROFILE=OFF UPLOAD_SUFFIX_ALLOWLIST=ON levels 'mode_change_preflight Vod foundation; echo \$MODE_CHANGE_TO') == foundation ]]"
check "blocked message names the fix"     "{ STUB_OUTPUTS='$FULL_OUT' CAPTIONS_PROFILE=ON levels 'mode_change_preflight Vod foundation' 2>&1 || true; } | grep -q 'set them back to their defaults first: .*CAPTIONS_PROFILE'"
check "level labels and next steps (4 levels + CMS add-on)" "[[ \$(levels 'level_label foundation') == 'level 1 (VOD Foundation)' ]] && levels 'next_steps full' | grep -q 'level 4 extensions; the Operator CMS add-on'"

echo "deployment/deploy.sh"
DRY=$(cd "$REPO" && VOD_ENV_FILE=none deployment/deploy.sh --email ops@test.dev --mode foundation --dry-run 2>&1 || true)
check "--mode foundation reaches cdk"     "grep -q -- '-c deploymentMode=foundation' <<<\"\$DRY\" && grep -q 'level 1 (VOD Foundation)' <<<\"\$DRY\""
check "--mode bogus is rejected"          "! (cd '$REPO' && VOD_ENV_FILE=none deployment/deploy.sh --email ops@test.dev --mode bogus --dry-run) >/dev/null 2>&1"
WARN_ARN="arn:aws:wafv2:us-east-1:111122223333:global/webacl/x/y"
DRY=$(cd "$REPO" && VOD_ENV_FILE=none deployment/deploy.sh --email ops@test.dev --waf-web-acl-arn "$WARN_ARN" --dry-run 2>&1 || true)
check "--waf-web-acl-arn reaches cdk"      "grep -q -- '-c wafWebAclArn=$WARN_ARN' <<<\"\$DRY\""
check "--waf-web-acl-arn rejects a REGIONAL ARN" "! (cd '$REPO' && VOD_ENV_FILE=none deployment/deploy.sh --email ops@test.dev --waf-web-acl-arn arn:aws:wafv2:eu-west-1:1:regional/webacl/x/y --dry-run) >/dev/null 2>&1"

echo "source/modules/waf/deploy.sh"
if [[ -f "$REPO/source/modules/waf/deploy.sh" ]]; then
  # Stub npm: `npm run cdk -- deploy --all ... --outputs-file F` (the WAF stack) writes a WebAclArn output to F;
  # every call is logged to $NPM_LOG. With node_modules present, ensure_workspace_deps runs no npm ci.
  mkdir -p "$TMP/bin3"; NPM_LOG="$TMP/npm.log"
  cat > "$TMP/bin3/npm" <<'STUB'
#!/bin/sh
printf '%s | %s\n' "$(pwd)" "$*" >> "$NPM_LOG"
prev=""
for a in "$@"; do
  if [ "$prev" = --outputs-file ]; then printf '{"Vod-waf":{"WebAclArn":"%s"}}\n' "$STUB_WAF_ARN" > "$a"; fi
  prev="$a"
done
exit 0
STUB
  chmod +x "$TMP/bin3/npm"
  waf_deploy() { env PATH="$TMP/bin3:$TMP/bin2:$PATH" NPM_LOG="$NPM_LOG" STUB_WAF_ARN="$WARN_ARN" VOD_ENV_FILE=none \
    EMAIL=ops@test.dev STACK_NAME=Vod WAF_ALLOWED_COUNTRIES=AU bash "$REPO/source/modules/waf/deploy.sh" "$@"; }
  : > "$NPM_LOG"
  out=$(waf_deploy --waf-only --arn-file "$TMP/waf-arn" 2>&1) || { fail "waf deploy --waf-only exited non-zero"; printf '%s\n' "$out" | tail -10; }
  check "--waf-only deploys only the WAF stack" "grep -q 'modules/waf | run cdk -- deploy --all -c stackName=Vod -c wafAllowedCountries=AU' '$NPM_LOG' && ! grep -q 'deploy VideoOnDemand' '$NPM_LOG'"
  check "--arn-file gets the WebACL ARN"     "[[ \$(cat '$TMP/waf-arn') == '$WARN_ARN' ]] && grep -q 'WAF_WEB_ACL_ARN=$WARN_ARN' <<<\"\$out\""
  : > "$NPM_LOG"
  out=$(waf_deploy --yes 2>&1) || { fail "waf deploy exited non-zero"; printf '%s\n' "$out" | tail -10; }
  check "core redeploy goes through deploy.sh (build + preflight)" "grep -q 'source/core | run build' '$NPM_LOG' && grep -q 'source/core | run cdk -- deploy VideoOnDemand .*-c wafWebAclArn=$WARN_ARN' '$NPM_LOG' && grep -q '^level: ' <<<\"\$out\""
  out=$(waf_deploy --dry-run 2>&1) || true
  check "waf --dry-run prints both steps"    "grep -q 'deployment/deploy.sh --waf-web-acl-arn <WebAclArn>' <<<\"\$out\" && grep -q 'dry-run' <<<\"\$out\""
else
  pass "WAF module not installed: skipped"
fi

echo "level 2+ settings follow CAPABILITIES (source/contract)"
# The level 2+ .env keys are hand-copied into deployment/lib/levels.sh (level2_settings_on, the step-down check)
# and scripts/configure.sh (the level 1 reset). Both must list exactly the CAPABILITIES envKeys with minLevel >= 2.
CONTRACT_DIST="$REPO/source/contract/dist/index.js"
if [[ -f "$CONTRACT_DIST" ]] && command -v node >/dev/null 2>&1; then
  want=$(node -e 'const { CAPABILITIES } = require(process.argv[1]); console.log(CAPABILITIES.filter((c) => c.minLevel >= 2).map((c) => c.envKey).sort().join("\n"))' "$CONTRACT_DIST")
  keys_in() { grep -oE '\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b' | sort -u; }
  same_keys() {  # same_keys NAME KEYS: pass when KEYS (one per line) equals the CAPABILITIES list, else show the diff
    local d
    if d=$(diff <(printf '%s\n' "$want") <(printf '%s\n' "$2")); then pass "$1 matches CAPABILITIES"
    else fail "$1 differs from CAPABILITIES (< contract, > script):"; printf '%s\n' "$d" | sed 's/^/          /'; fi
  }
  same_keys "levels.sh level2_settings_on" "$(sed -n '/^level2_settings_on()/,/^}/p' "$REPO/deployment/lib/levels.sh" | keys_in)"
  same_keys "configure.sh level 1 reset" \
    "$(awk '/^if is_foundation; then$/{p=1; next} p && /^fi$/{exit} p' "$REPO/scripts/configure.sh" | grep -v '^[[:space:]]*#' | keys_in)"
elif [[ -n "${CI:-}" ]]; then
  fail "CAPABILITIES parity: build source/contract first (npm run build -w @vod/contract)"
else
  pass "CAPABILITIES parity skipped: source/contract/dist not built (npm run build -w @vod/contract)"
fi

echo
if (( FAILS )); then echo "$FAILS check(s) failed"; exit 1; fi
echo "all checks passed"
