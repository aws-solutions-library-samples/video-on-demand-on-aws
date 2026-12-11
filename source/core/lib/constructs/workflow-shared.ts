/*********************************************************************************************************************
 *  Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.                                           *
 *                                                                                                                    *
 *  Licensed under the Apache License, Version 2.0 (the "License"). You may not use this file except in compliance    *
 *  with the License. A copy of the License is located at                                                             *
 *                                                                                                                    *
 *      http://www.apache.org/licenses/LICENSE-2.0                                                                    *
 *                                                                                                                    *
 *  or in the 'license' file accompanying this file. This file is distributed on an 'AS IS' BASIS, WITHOUT WARRANTIES *
 *  OR CONDITIONS OF ANY KIND, express or implied. See the License for the specific language governing permissions    *
 *  and limitations under the License.                                                                                *
 *********************************************************************************************************************/

/**
 * Building blocks shared by the level 1 (VOD Foundation) transcode workflow and the level 2+ (VOD on AWS)
 * Orchestrator workflow, so both get the same least-privilege IAM, logging and trigger shape. Every helper
 * creates its resources in the `scope` it is given, so moving code here keeps logical IDs unchanged.
 */

import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { NagSuppressions } from 'cdk-nag';

import type { IStorageConstruct } from './interfaces';

/**
 * Managed EventBridge rules that the Step Functions `.sync` service-integration patterns rely on
 * to receive completion events. Step Functions creates/updates them lazily, so the state-machine
 * role needs `events:PutRule`/`events:PutTargets`/`events:DescribeRule` on each.
 */
export const MEDIACONVERT_SYNC_RULE = 'StepFunctionsGetEventsForMediaConvertJobRule';
export const NESTED_EXECUTION_SYNC_RULE = 'StepFunctionsGetEventsForStepFunctionsExecutionRule';

/** Actions Step Functions needs on a managed `.sync` EventBridge rule. */
const SYNC_RULE_ACTIONS = ['events:PutTargets', 'events:PutRule', 'events:DescribeRule'];

/**
 * The `states.amazonaws.com` principal for one state machine's execution role, with the confused-deputy
 * guard Step Functions documents: only this account, and only the state machine named `<stack>-<stage>`.
 * The ARN is built from the fixed name (not the state machine's token), so there is no role <-> state
 * machine dependency cycle.
 */
export function stateMachinePrincipal(scope: Construct, stage: string): iam.ServicePrincipal {
  return new iam.ServicePrincipal('states.amazonaws.com', {
    conditions: {
      StringEquals: { 'aws:SourceAccount': cdk.Aws.ACCOUNT_ID },
      ArnLike: {
        'aws:SourceArn': cdk.Stack.of(scope).formatArn({
          service: 'states',
          resource: 'stateMachine',
          resourceName: `${cdk.Aws.STACK_NAME}-${stage}`,
          arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
        }),
      },
    },
  });
}

/**
 * Build the level-ALL CloudWatch logging configuration for a state machine (log group `<name>LogGroup`
 * in `scope`). `includeExecutionData` defaults to true (full observability).
 */
export function buildLogging(scope: Construct, name: string, includeExecutionData = true): sfn.LogOptions {
  const logGroup = new logs.LogGroup(scope, `${name}LogGroup`, {
    retention: logs.RetentionDays.ONE_YEAR,
    // RETAIN: execution logs survive a deployment-mode change (which replaces the state machines) and a
    // stack delete; they still expire after the one-year retention.
    removalPolicy: cdk.RemovalPolicy.RETAIN,
  });
  return {
    destination: logGroup,
    level: sfn.LogLevel.ALL,
    includeExecutionData,
  };
}

/**
 * Grant a state-machine role the events actions Step Functions needs on a managed `.sync`
 * EventBridge rule (`StepFunctionsGetEventsFor...Rule`) on the default bus.
 */
export function grantSyncRule(scope: Construct, role: iam.Role, ruleName: string): void {
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: SYNC_RULE_ACTIONS,
      resources: [cdk.Stack.of(scope).formatArn({ service: 'events', resource: 'rule', resourceName: ruleName })],
    }),
  );
}

/**
 * Grant a state-machine role usage of the AWS-managed `aws/sns` or `aws/sqs` KMS key. The
 * managed-key ARN is not known at synth, so the statement is scoped to this account's keys and
 * constrained by a `kms:ViaService` condition to the specific service.
 */
export function grantManagedKeyUsage(scope: Construct, role: iam.Role, service: 'sns' | 'sqs'): void {
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: ['kms:GenerateDataKey', 'kms:Decrypt'],
      resources: [cdk.Stack.of(scope).formatArn({ service: 'kms', resource: 'key', resourceName: '*' })],
      conditions: {
        StringEquals: { 'kms:ViaService': `${service}.${cdk.Aws.REGION}.amazonaws.com` },
      },
    }),
  );
}

/**
 * Grant a state-machine role what `mediaconvert:createJob.sync` needs: CreateJob + TagResource, GetJob +
 * CancelJob on solution-tagged jobs only (the ASL tags every job `SolutionId=SO9674`), and `iam:PassRole`
 * of the MediaConvert service role to MediaConvert only.
 */
export function grantMediaConvertJobs(scope: Construct, role: iam.Role, mediaConvertRoleArn: string): void {
  const stack = cdk.Stack.of(scope);
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      // CreateJob with Tags atomically calls TagResource on the new job, so both are required.
      actions: ['mediaconvert:CreateJob', 'mediaconvert:TagResource'],
      // CreateJob references queue/preset/template sub-resources not known at synth; the created
      // job id is also runtime-generated. Scoped to this account's MediaConvert resources.
      resources: [stack.formatArn({ service: 'mediaconvert', resource: '*' })],
    }),
  );
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      // createJob.sync polls GetJob for completion and CancelJob on abort/timeout.
      actions: ['mediaconvert:GetJob', 'mediaconvert:CancelJob'],
      resources: [stack.formatArn({ service: 'mediaconvert', resource: 'jobs', resourceName: '*' })],
      // The ASL tags every job with SolutionId=SO9674; constrain to solution-owned jobs.
      conditions: { StringEquals: { 'aws:ResourceTag/SolutionId': 'SO9674' } },
    }),
  );
  // createJob.sync passes the MediaConvert service role to MediaConvert.
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: ['iam:PassRole'],
      resources: [mediaConvertRoleArn],
      conditions: { StringEquals: { 'iam:PassedToService': 'mediaconvert.amazonaws.com' } },
    }),
  );
}

/**
 * Add a reasoned AwsSolutions-IAM5 suppression to a state-machine role (and its default policy).
 * Every wildcard on these roles is API-mandated or references an ARN not known at synth; the
 * enumerated reasons document each one.
 */
export function suppressRoleIam5(role: iam.Role, reasons: readonly string[]): void {
  NagSuppressions.addResourceSuppressions(role, [{ id: 'AwsSolutions-IAM5', reason: reasons.join(' ') }], true);
}

/**
 * Video file suffixes that start a workflow when the upload-suffix allowlist is on (always at level 1), matched
 * in any case: VOD Foundation v2's list plus `.ts` (MPEG-TS). Keep the Operator CMS upload accept list
 * (`source/cms/frontend/src/pages/Upload.tsx`) a subset of this list.
 */
export const VIDEO_SUFFIXES = ['.mpg', '.mp4', '.m4v', '.mov', '.m2ts', '.ts', '.mxf', '.mkv', '.mpeg', '.webm', '.h264', '.wmv'];

/** EventBridge key filter that matches only the video suffixes above, in any case (`.mp4`, `.MP4`, `.Mp4`). */
export function videoSuffixKeyFilter(): unknown[] {
  return VIDEO_SUFFIXES.map((s) => ({ suffix: { 'equals-ignore-case': s } }));
}

export interface TriggerRuleProps {
  /** Construct id prefix: creates `<prefix>RuleDlq`, `<prefix>RuleRole` and `<prefix>Rule`. */
  readonly idPrefix: string;
  /** The state machine an upload starts. */
  readonly target: sfn.IStateMachine;
  readonly storage: IStorageConstruct;
  /** EventBridge `detail.object.key` filter. */
  readonly keyFilter: unknown[];
  readonly ruleDescription: string;
  readonly roleDescription: string;
  readonly dlqSuppressionReason: string;
}

export interface TriggerRule {
  readonly rule: events.Rule;
  /** Dead-letter queue for uploads that fail to start the workflow (alarmed by the notifications construct). */
  readonly dlq: sqs.Queue;
}

/**
 * S3 -> EventBridge (default bus) -> state machine rule, with an SQS dead-letter queue and an explicit
 * invocation role. The target input is the whole event; the ASL reads `$.detail.bucket.name` /
 * `$.detail.object.key`.
 */
export function buildTriggerRule(scope: Construct, props: TriggerRuleProps): TriggerRule {
  const stack = cdk.Stack.of(scope);
  const dlq = new sqs.Queue(scope, `${props.idPrefix}RuleDlq`, {
    encryption: sqs.QueueEncryption.SQS_MANAGED,
    enforceSSL: true,
    retentionPeriod: cdk.Duration.days(14),
  });
  NagSuppressions.addResourceSuppressions(dlq, [{ id: 'AwsSolutions-SQS3', reason: props.dlqSuppressionReason }]);

  const role = new iam.Role(scope, `${props.idPrefix}RuleRole`, {
    // Confused-deputy guard: only EventBridge rules in this account. The rule's name is generated, and
    // naming it here would be circular (the rule's target references this role), so any rule ARN.
    assumedBy: new iam.ServicePrincipal('events.amazonaws.com', {
      conditions: {
        StringEquals: { 'aws:SourceAccount': cdk.Aws.ACCOUNT_ID },
        ArnLike: { 'aws:SourceArn': stack.formatArn({ service: 'events', resource: 'rule', resourceName: '*' }) },
      },
    }),
    description: props.roleDescription,
  });

  const eventPattern: events.EventPattern = {
    source: ['aws.s3'],
    detailType: ['Object Created'],
    detail: {
      bucket: { name: [props.storage.sourceBucket.bucketName] },
      object: { key: props.keyFilter },
    },
  };
  const rule = new events.Rule(scope, `${props.idPrefix}Rule`, {
    description: props.ruleDescription,
    eventPattern,
  });
  // SfnStateMachine grants states:StartExecution on the target to the supplied invocation role.
  // Keep EventBridge's default retry policy (exponential backoff), capped at 2 hours, before the event goes to
  // the DLQ (which alarms). Do not set retryAttempts: a small count would dead-letter throttled bulk uploads
  // within minutes.
  rule.addTarget(
    new targets.SfnStateMachine(props.target, {
      deadLetterQueue: dlq,
      role,
      maxEventAge: cdk.Duration.hours(2),
    }),
  );
  return { rule, dlq };
}
