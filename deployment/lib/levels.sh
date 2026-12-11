#!/usr/bin/env bash
#
# Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
#
# levels.sh - the feature levels and the mode-change preflight shared by deployment/deploy.sh and
# scripts/deploy-wizard.sh. Source this file; do not execute it. Needs the AWS CLI for the AWS checks.
#
#   1 VOD Foundation   DEPLOYMENT_MODE=foundation   one transcode state machine
#   2 VOD on AWS       DEPLOYMENT_MODE=full         Orchestrator + Ingest, Process, Publish (default)
#   3 Feature flags    *_PROFILE / PER_FRAME_METRICS on the level 2 core stack
#   4 Extensions       VOD_EXTENSIONS and the companion modules under source/modules
#
# The Operator CMS (DEPLOY_CMS=true) is an add-on, not a level: a companion stack that works with every level and
# needs no redeploy when the level changes.

# valid_mode MODE: MODE is a DEPLOYMENT_MODE value.
valid_mode() { [[ "${1:-}" == full || "${1:-}" == foundation ]]; }

# level_label MODE: "level 1 (VOD Foundation)" | "level 2 (VOD on AWS)".
level_label() {
  case "$1" in
    foundation) printf 'level 1 (VOD Foundation)' ;;
    full) printf 'level 2 (VOD on AWS)' ;;
    *) printf 'unknown level' ;;
  esac
}

# entry_machine_suffix MODE: the per-asset state machine a mode runs (${STACK}-<suffix>).
entry_machine_suffix() { if [[ "$1" == foundation ]]; then printf 'transcode'; else printf 'orchestrator'; fi; }

# next_steps MODE: one line naming what to turn on next from MODE.
next_steps() {
  if [[ "$1" == foundation ]]; then
    printf 'level 2 VOD on AWS (DEPLOYMENT_MODE=full), then level 3 feature flags and level 4 extensions; the Operator CMS add-on (DEPLOY_CMS=true) works at any level'
  else
    printf 'level 3 feature flags (*_PROFILE=ON) and level 4 extensions; the Operator CMS add-on (DEPLOY_CMS=true) works at any level'
  fi
}

# stack_output STACK KEY: one CloudFormation output of STACK (empty when absent or the stack doesn't exist).
stack_output() {
  local v
  v=$(aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text 2>/dev/null) || return 0
  [[ "$v" == None ]] || printf '%s' "$v"
}

# deployed_mode STACK: the mode of a deployed core stack, from its outputs (full | foundation), or empty
# when the stack doesn't exist yet.
deployed_mode() {
  local outs
  outs=$(aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[].OutputKey" --output text 2>/dev/null) || return 0
  case " $(printf '%s' "$outs" | tr '\t\n' '  ') " in
    *" TranscodeStateMachineArn "*) printf 'foundation' ;;
    *" OrchestratorStateMachineArn "*) printf 'full' ;;
  esac
}

# level2_settings_on: the .env settings (already loaded into the shell) that need level 2 or above and differ
# from their defaults, space-separated. Level 1 synth rejects every one of them. DEPLOY_CMS is not one: the
# Operator CMS add-on works at every level.
level2_settings_on() {
  local on=()
  [[ "${ENABLE_SQS:-false}" == true ]] && on+=(ENABLE_SQS)
  [[ "${ARCHIVE_SOURCE:-NONE}" != NONE ]] && on+=(ARCHIVE_SOURCE)
  # Level 1 always uses the video allowlist: only an explicit value other than ON blocks the step down.
  [[ -n "${UPLOAD_SUFFIX_ALLOWLIST:-}" && "${UPLOAD_SUFFIX_ALLOWLIST}" != ON ]] && on+=(UPLOAD_SUFFIX_ALLOWLIST)
  [[ "${THUMBNAILS_PROFILE:-OFF}" == ON ]] && on+=(THUMBNAILS_PROFILE)
  local k
  for k in PACKAGING_PROFILE AD_MARKERS_PROFILE CAPTIONS_PROFILE PER_FRAME_METRICS; do
    [[ "${!k:-OFF}" == ON ]] && on+=("$k")
  done
  [[ -n "$(printf '%s' "${VOD_EXTENSIONS:-}" | tr -d '[:space:],')" ]] && on+=(VOD_EXTENSIONS)
  printf '%s' "${on[*]+"${on[*]}"}"
}

# trigger_dlq_url STACK: the URL of the EventBridge trigger rule's dead-letter queue (logical ID *RuleDlq*).
trigger_dlq_url() {
  aws cloudformation describe-stack-resources --stack-name "$1" \
    --query "StackResources[?ResourceType=='AWS::SQS::Queue' && contains(LogicalResourceId, 'RuleDlq')].PhysicalResourceId | [0]" \
    --output text 2>/dev/null | sed 's/^None$//' || true
}

# cms_needs_orchestrator STACK: true when STACK-cms is deployed and its template still references
# /<stack>/OrchestratorStateMachineArn (an Operator CMS from before v7.3).
cms_needs_orchestrator() {
  local body
  body=$(aws cloudformation get-template --stack-name "$1-cms" --query TemplateBody --output json 2>/dev/null) || return 1
  [[ "$body" == *OrchestratorStateMachineArn* ]]
}

# MODE_CHANGE_FROM / MODE_CHANGE_TO are set by mode_change_preflight when the deploy changes the level.
# shellcheck disable=SC2034  # read by the scripts that source this file
MODE_CHANGE_FROM=""; MODE_CHANGE_TO=""

# mode_change_preflight STACK TARGET_MODE: check a deploy that may switch the core stack between level 1 and
# level 2. Returns 0 when the deploy may go ahead (no stack yet, same mode, or a safe switch; a switch sets
# MODE_CHANGE_FROM/TO so the caller can confirm), 1 with the reasons on stderr when it must not:
#   - executions of the deployed entry state machine are RUNNING (they would be cut off),
#   - the trigger DLQ has visible messages (uploads that never started a workflow; re-drive them first),
#   - stepping down to level 1 while level 2+ settings are on,
#   - stepping down to level 1 while a pre-7.3 Operator CMS stack is deployed (its template resolves
#     /<stack>/OrchestratorStateMachineArn, which level 1 removes). A v7.3+ CMS adapts to any level.
mode_change_preflight() {
  local stack="$1" target="$2" current arn running dlq visible blockers=() on
  MODE_CHANGE_FROM=""; MODE_CHANGE_TO=""
  current=$(deployed_mode "$stack")
  [[ -z "$current" || "$current" == "$target" ]] && return 0
  if [[ "$current" == foundation ]]; then arn=$(stack_output "$stack" TranscodeStateMachineArn)
  else arn=$(stack_output "$stack" OrchestratorStateMachineArn); fi
  if [[ -n "$arn" ]]; then
    running=$(aws stepfunctions list-executions --state-machine-arn "$arn" --status-filter RUNNING \
      --max-results 1 --query 'length(executions)' --output text 2>/dev/null || echo 0)
    [[ "$running" =~ ^[1-9] ]] && blockers+=("executions of $stack-$(entry_machine_suffix "$current") are RUNNING: wait for them to finish")
  fi
  dlq=$(trigger_dlq_url "$stack")
  if [[ -n "$dlq" ]]; then
    visible=$(aws sqs get-queue-attributes --queue-url "$dlq" --attribute-names ApproximateNumberOfMessages \
      --query 'Attributes.ApproximateNumberOfMessages' --output text 2>/dev/null || echo 0)
    [[ "$visible" =~ ^[1-9] ]] && blockers+=("the trigger dead-letter queue has $visible message(s): uploads that never started a workflow. Re-upload or purge them first ($dlq)")
  fi
  if [[ "$target" == foundation ]]; then
    on=$(level2_settings_on)
    [[ -n "$on" ]] && blockers+=("these settings need level 2 or above; set them back to their defaults first: $on")
    if cms_needs_orchestrator "$stack"; then
      blockers+=("the Operator CMS stack $stack-cms predates v7.3 and needs level 2: redeploy it from this release first (source/cms/scripts/deploy-all.sh), then step down")
    fi
  fi
  if (( ${#blockers[@]} )); then
    printf 'error: %s is on %s; switching to %s is blocked:\n' "$stack" "$(level_label "$current")" "$(level_label "$target")" >&2
    printf '  - %s\n' "${blockers[@]}" >&2
    return 1
  fi
  # shellcheck disable=SC2034  # read by the scripts that source this file
  MODE_CHANGE_FROM="$current"
  # shellcheck disable=SC2034
  MODE_CHANGE_TO="$target"
  return 0
}
