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
 * WorkflowConstruct — the level 2+ (VOD on AWS) workflow of the core stack.
 *
 * Builds the four native-integration Step Functions state machines from the raw ASL definitions
 * under `lib/state-machines/*.asl.json`:
 *   - a single **Orchestrator** state machine (the per-asset source of truth), and
 *   - three stage state machines it invokes as child executions: **Ingest**, **Process**, **Publish**.
 *
 * Because the definitions are supplied as strings (`DefinitionBody.fromString`), CDK does NOT parse
 * them to derive an execution role (no auto-IAM) — so this construct authors four explicit
 * least-privilege roles that carry EXACTLY the permissions each state machine's Tasks need at
 * runtime, plus the CloudWatch-Logs vended-delivery and X-Ray statements that the `StateMachine`
 * construct adds automatically once logging + tracing are enabled.
 *
 * The stage machines are built first (Publish -> Process -> Ingest) and the Orchestrator last, so
 * the Orchestrator's `states:startExecution.sync:2` tasks can reference the (already-created) child
 * ARNs. The three stages do not chain to each other; the Orchestrator is the sole chainer, which yields ONE
 * execution ARN per asset, a single Catch, and a single centralized failure record + notification.
 *
 * The Orchestrator is driven by an S3 -> EventBridge rule (default bus, detail-type "Object
 * Created", filtered to the source bucket) whose target is the Orchestrator state machine, with a
 * dedicated SQS dead-letter queue and an explicit EventBridge invocation role granting
 * `states:StartExecution`.
 */

import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';

import { loadAsl, composeProcessAsl, composeOrchestratorAsl } from '../asl';
import { extensionsWith, WorkflowExtensionResult } from '../extensions';
import { IWorkflowConstruct, WorkflowConstructProps } from './interfaces';
import {
  MEDIACONVERT_SYNC_RULE,
  NESTED_EXECUTION_SYNC_RULE,
  TriggerRule,
  buildLogging,
  buildTriggerRule,
  grantManagedKeyUsage,
  grantMediaConvertJobs,
  grantSyncRule,
  stateMachinePrincipal,
  suppressRoleIam5,
  videoSuffixKeyFilter,
} from './workflow-shared';

/** Actions Step Functions needs on the executions of a downstream `.sync` state machine. */
const NESTED_EXECUTION_ACTIONS = ['states:DescribeExecution', 'states:StopExecution'];

export class WorkflowConstruct extends Construct implements IWorkflowConstruct {
  public readonly orchestratorSm: sfn.StateMachine;
  public readonly ingestSm: sfn.StateMachine;
  public readonly processSm: sfn.StateMachine;
  public readonly publishSm: sfn.StateMachine;

  public readonly orchestratorSmArn: string;
  public readonly ingestSmArn: string;
  public readonly processSmArn: string;
  public readonly publishSmArn: string;
  public readonly extensionResults: readonly WorkflowExtensionResult[];
  public readonly trigger: TriggerRule;

  constructor(scope: Construct, id: string, props: WorkflowConstructProps) {
    super(scope, id);

    const { context, storage, notifications, delivery, media } = props;

    // --------------------------------------------------------------------------------------------
    // Publish stage state machine (leaf — invoked by the Orchestrator; no child of its own).
    // --------------------------------------------------------------------------------------------
    const publishRole = new iam.Role(this, 'PublishStateMachineRole', {
      assumedBy: stateMachinePrincipal(this, 'publish'),
      description: 'Execution role for the VOD Publish stage state machine (native integrations).',
    });
    // Tag Source: native s3:putObjectTagging on the source object (Glacier/Deep Archive opt-in).
    storage.grantSourceTagging(publishRole);
    // Record Publish: dynamodb:updateItem.
    storage.grantTableUpdate(publishRole);
    // Notify Success: native sns:publish (+ aws/sns KMS).
    notifications.topic.grantPublish(publishRole);
    grantManagedKeyUsage(this, publishRole, 'sns');
    // Send SQS Message: native sqs:sendMessage (+ aws/sqs KMS for the KMS_MANAGED queue).
    notifications.queue.grantSendMessages(publishRole);
    grantManagedKeyUsage(this, publishRole, 'sqs');

    this.publishSm = new sfn.StateMachine(this, 'PublishStateMachine', {
      stateMachineName: `${cdk.Aws.STACK_NAME}-publish`,
      role: publishRole,
      definitionBody: sfn.DefinitionBody.fromString(JSON.stringify(loadAsl('publish'))),
      definitionSubstitutions: {
        STACK_NAME: cdk.Aws.STACK_NAME,
        DYNAMODB_TABLE: storage.table.tableName,
        SNS_TOPIC_ARN: notifications.topic.topicArn,
        SQS_QUEUE_URL: notifications.queueUrl,
      },
      logs: buildLogging(this, 'Publish'),
      tracingEnabled: true,
    });
    this.publishSmArn = this.publishSm.stateMachineArn;
    suppressRoleIam5(
      publishRole,
      [
        'kms:GenerateDataKey/kms:Decrypt on the aws/sns and aws/sqs AWS-managed keys: their key ARNs are unknown at synth, so the statements are scoped to account keys constrained by a kms:ViaService (sns/sqs) condition.',
        's3:PutObjectTagging is scoped to source-bucket objects (source/*), an object-key wildcard mandated by the S3 tagging API.',
        'logs:*LogDelivery/PutResourcePolicy/Describe* (vended log delivery) and xray:Put*/Get* are added automatically by the aws-stepfunctions StateMachine construct once logging + tracing are enabled and require resource "*" per those APIs.',
      ],
    );

    // --------------------------------------------------------------------------------------------
    // Process stage state machine (invoked by the Orchestrator; no child of its own).
    // --------------------------------------------------------------------------------------------
    const processRole = new iam.Role(this, 'ProcessStateMachineRole', {
      assumedBy: stateMachinePrincipal(this, 'process'),
      description: 'Execution role for the VOD Process stage state machine (native integrations).',
    });
    // Encode {SD,HD,UHD}: mediaconvert:createJob.sync (CreateJob/TagResource, tag-scoped GetJob/CancelJob, PassRole).
    grantMediaConvertJobs(this, processRole, media.roleArn);
    // Managed EventBridge rule for createJob.sync.
    grantSyncRule(this, processRole, MEDIACONVERT_SYNC_RULE);
    // Record Job: dynamodb:updateItem.
    storage.grantTableUpdate(processRole);

    // Extensions may register Process substitutions (for tokens their settings/ASL hooks emitted) and may
    // turn Process execution-data logging off (e.g. when a deploy-resolved secret is in the definition).
    const processExtensionSubstitutions = Object.assign(
      {},
      ...extensionsWith(context.extensions, 'processSubstitutions').map((e) => e.processSubstitutions(this, storage)),
    ) as Record<string, string>;
    const processExecutionData = extensionsWith(context.extensions, 'processExecutionDataLogging').every((e) =>
      e.processExecutionDataLogging(),
    );

    this.processSm = new sfn.StateMachine(this, 'ProcessStateMachine', {
      stateMachineName: `${cdk.Aws.STACK_NAME}-process`,
      role: processRole,
      // composeProcessAsl(context) splices each tier's Settings OBJECT into the Encode states before
      // stringify, so MediaConvert receives an object (not a string). JOB_SETTINGS_* remain only in
      // Comment fields and are deliberately NOT registered as substitutions. When
      // context.packagingProfile === 'ON' it also injects the two-job packaging feature flag states
      // (which reference ${INTERMEDIATE_BUCKET}); OFF renders byte-identical to the default core.
      definitionBody: sfn.DefinitionBody.fromString(JSON.stringify(composeProcessAsl(context))),
      definitionSubstitutions: {
        STACK_NAME: cdk.Aws.STACK_NAME,
        DYNAMODB_TABLE: storage.table.tableName,
        DESTINATION_BUCKET: storage.destinationBucket.bucketName,
        CLOUDFRONT_DOMAIN: delivery.distributionDomainName,
        MEDIACONVERT_ROLE_ARN: media.roleArn,
        MEDIACONVERT_QUEUE_ARN: media.queueArn,
        // Intermediate mezzanine bucket for the packaging feature flag (only referenced/registered when ON).
        ...(context.packagingProfile === 'ON' && storage.intermediateBucket
          ? { INTERMEDIATE_BUCKET: storage.intermediateBucket.bucketName }
          : {}),
        ...processExtensionSubstitutions,
      },
      // Full observability unless an extension keeps execution data out of the logs. Level ALL either way.
      logs: buildLogging(this, 'Process', processExecutionData),
      tracingEnabled: true,
    });
    this.processSmArn = this.processSm.stateMachineArn;
    suppressRoleIam5(
      processRole,
      [
        'mediaconvert:CreateJob/TagResource are scoped to this account/region MediaConvert resources (arn:...:mediaconvert:...:*) because CreateJob references queue/preset/template sub-resources not known at synth and TagResource targets the runtime-generated job id (CreateJob with Tags calls TagResource atomically).',
        'mediaconvert:GetJob/CancelJob are scoped to jobs/* (job ids are runtime-generated) and further constrained by the aws:ResourceTag/SolutionId=SO9674 resource-tag condition.',
        'logs vended-delivery (logs:*LogDelivery/PutResourcePolicy/Describe*) and xray:Put*/Get* are auto-added by the StateMachine construct and require resource "*".',
      ],
    );

    // --------------------------------------------------------------------------------------------
    // Ingest stage state machine (invoked by the Orchestrator; no child of its own).
    // --------------------------------------------------------------------------------------------
    const ingestRole = new iam.Role(this, 'IngestStateMachineRole', {
      assumedBy: stateMachinePrincipal(this, 'ingest'),
      description: 'Execution role for the VOD Ingest stage state machine (native integrations).',
    });
    // Probe: MediaConvert Probe supports no resource-level permissions, so resource must be "*".
    ingestRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['mediaconvert:Probe'],
        resources: ['*'],
      }),
    );
    // Probe reads the source object with the caller's credentials.
    storage.grantSourceRead(ingestRole);
    // Record Ingest: dynamodb:updateItem (attaches the probe result to the orchestrator's item).
    storage.grantTableUpdate(ingestRole);
    // Notify Ingest: native sns:publish (+ aws/sns KMS).
    notifications.topic.grantPublish(ingestRole);
    grantManagedKeyUsage(this, ingestRole, 'sns');

    this.ingestSm = new sfn.StateMachine(this, 'IngestStateMachine', {
      stateMachineName: `${cdk.Aws.STACK_NAME}-ingest`,
      role: ingestRole,
      definitionBody: sfn.DefinitionBody.fromString(JSON.stringify(loadAsl('ingest'))),
      definitionSubstitutions: {
        STACK_NAME: cdk.Aws.STACK_NAME,
        DYNAMODB_TABLE: storage.table.tableName,
        SNS_TOPIC_ARN: notifications.topic.topicArn,
      },
      logs: buildLogging(this, 'Ingest'),
      tracingEnabled: true,
    });
    this.ingestSmArn = this.ingestSm.stateMachineArn;
    suppressRoleIam5(
      ingestRole,
      [
        'mediaconvert:Probe requires resource "*" — the Probe API supports no resource-level permissions.',
        'kms:GenerateDataKey/kms:Decrypt on the aws/sns AWS-managed key: its ARN is unknown at synth, so scoped to account keys constrained by kms:ViaService=sns.',
        's3:GetObject is scoped to source-bucket objects (source/*), an object-key wildcard mandated by the S3 read API.',
        'logs vended-delivery (logs:*LogDelivery/PutResourcePolicy/Describe*) and xray:Put*/Get* are auto-added by the StateMachine construct and require resource "*".',
      ],
    );

    // --------------------------------------------------------------------------------------------
    // Orchestrator state machine (the per-asset source of truth; built last so it can reference
    // the three child ARNs). Runs Ingest/Process/Publish as startExecution.sync:2 child executions,
    // creates the DynamoDB item up front, and owns the single Error record + failure notification.
    // --------------------------------------------------------------------------------------------
    const orchestratorRole = new iam.Role(this, 'OrchestratorStateMachineRole', {
      assumedBy: stateMachinePrincipal(this, 'orchestrator'),
      description: 'Execution role for the VOD Orchestrator state machine (native integrations).',
    });
    // Record Started: dynamodb:putItem. Record Failure: dynamodb:updateItem.
    storage.grantTablePut(orchestratorRole);
    storage.grantTableUpdate(orchestratorRole);
    // Notify Failure: native sns:publish (+ aws/sns KMS).
    notifications.topic.grantPublish(orchestratorRole);
    grantManagedKeyUsage(this, orchestratorRole, 'sns');
    // Managed EventBridge rule for the nested startExecution.sync:2 completion events.
    grantSyncRule(this, orchestratorRole, NESTED_EXECUTION_SYNC_RULE);
    // Ad-markers feature flag: Read ESAM Sidecar (s3:getObject) reads the per-asset <source>.esam.xml.
    const adMarkersEnabled = context.adMarkersProfile === 'ON';
    const captionsEnabled = context.captionsProfile === 'ON';
    // Both sidecar feature flags read per-asset companions in the source bucket from the Orchestrator:
    // <source>.json (the metadata whose flags gate the sidecar reads), then ad-markers GETs
    // <source>.esam.xml and captions HEADs <source>.vtt. Either needs source/* read.
    if (adMarkersEnabled || captionsEnabled) {
      storage.grantSourceRead(orchestratorRole);
    }
    // Extensions: their own state machines/roles in this scope, plus the Orchestrator grants and
    // substitutions for the states their orchestratorAsl hooks injected.
    this.extensionResults = extensionsWith(context.extensions, 'workflow').map((e) =>
      e.workflow({
        scope: this,
        context,
        storage,
        orchestratorRole,
        buildLogging: (name, includeExecutionData) => buildLogging(this, name, includeExecutionData),
      }),
    );
    // Run each stage as a child: StartExecution + Describe/StopExecution on its executions.
    for (const childSm of [this.ingestSm, this.processSm, this.publishSm]) {
      childSm.grantStartExecution(orchestratorRole);
      childSm.grantExecution(orchestratorRole, ...NESTED_EXECUTION_ACTIONS);
    }

    this.orchestratorSm = new sfn.StateMachine(this, 'OrchestratorStateMachine', {
      stateMachineName: `${cdk.Aws.STACK_NAME}-orchestrator`,
      role: orchestratorRole,
      // composeOrchestratorAsl(context) injects the Read ESAM Sidecar (s3:getObject) state when
      // adMarkersProfile=ON; OFF renders byte-identical to the on-disk orchestrator ASL.
      definitionBody: sfn.DefinitionBody.fromString(JSON.stringify(composeOrchestratorAsl(context))),
      definitionSubstitutions: {
        STACK_NAME: cdk.Aws.STACK_NAME,
        ARCHIVE_SOURCE: context.archiveSource,
        ENABLE_SNS: context.enableSns,
        ENABLE_SQS: context.enableSqs,
        DYNAMODB_TABLE: storage.table.tableName,
        SNS_TOPIC_ARN: notifications.topic.topicArn,
        INGEST_STATE_MACHINE_ARN: this.ingestSm.stateMachineArn,
        PROCESS_STATE_MACHINE_ARN: this.processSm.stateMachineArn,
        PUBLISH_STATE_MACHINE_ARN: this.publishSm.stateMachineArn,
        // Per-frame-metrics feature flag (perFrameMetrics=ON): surface the QC toggle in Load Job Config's
        // $.config block. Registered exactly when composeOrchestratorAsl injected the token; OFF leaves
        // the orchestrator definition byte-identical (no token, no substitution).
        ...(context.perFrameMetrics === 'ON' ? { PER_FRAME_METRICS: context.perFrameMetrics } : {}),
        // Captions feature flag (captionsProfile=ON): surface the toggle in Load Job Config's $.config block.
        // Registered exactly when composeOrchestratorAsl injected the ${CAPTIONS_PROFILE} token; OFF leaves
        // the orchestrator definition byte-identical.
        ...(captionsEnabled ? { CAPTIONS_PROFILE: context.captionsProfile } : {}),
        // Extensions: registered exactly when their orchestratorAsl hooks injected the tokens.
        ...Object.assign({}, ...this.extensionResults.map((r) => r.orchestratorSubstitutions ?? {})),
      },
      logs: buildLogging(this, 'Orchestrator'),
      tracingEnabled: true,
    });
    this.orchestratorSmArn = this.orchestratorSm.stateMachineArn;
    suppressRoleIam5(
      orchestratorRole,
      [
        'kms:GenerateDataKey/kms:Decrypt on the aws/sns AWS-managed key: its ARN is unknown at synth, so scoped to account keys constrained by kms:ViaService=sns.',
        'states:DescribeExecution/StopExecution target the Ingest/Process/Publish child executions (execution:<name>:*), a runtime execution-id wildcard required by startExecution.sync:2.',
        'logs vended-delivery (logs:*LogDelivery/PutResourcePolicy/Describe*) and xray:Put*/Get* are auto-added by the StateMachine construct and require resource "*".',
        ...(adMarkersEnabled
          ? [
              's3:GetObject is scoped to source-bucket objects (source/*) for the asset-metadata and ESAM sidecar reads (adMarkersProfile=ON); the object-key wildcard is mandated by the S3 read API.',
            ]
          : []),
        ...(captionsEnabled
          ? [
              's3:GetObject/s3:HeadObject is scoped to source-bucket objects (source/*) for the asset-metadata and caption sidecar reads (captionsProfile=ON); the object-key wildcard is mandated by the S3 read API.',
            ]
          : []),
      ],
    );

    // --------------------------------------------------------------------------------------------
    // S3 -> EventBridge -> Orchestrator rule (default bus), with an SQS DLQ + explicit invocation role.
    // --------------------------------------------------------------------------------------------
    this.trigger = buildTriggerRule(this, {
      idPrefix: 'Orchestrator',
      target: this.orchestratorSm,
      storage,
      // Exclude per-asset sidecar companion files from triggering a workflow: the ad-markers ESAM
      // sidecar (<source>.esam.xml), the operator-console metadata sidecar (<source>.json), and, when
      // captionsProfile=ON, the caption sidecar (<source>.vtt). They accompany the source video and are
      // read by the workflow (or reserved for it), not media objects of their own.
      // uploadSuffixAllowlist=ON: only video file suffixes start a workflow (sidecars never match).
      keyFilter:
        context.uploadSuffixAllowlist === 'ON'
          ? videoSuffixKeyFilter()
          : [
              {
                'anything-but': {
                  suffix: captionsEnabled ? ['.esam.xml', '.json', '.vtt'] : ['.esam.xml', '.json'],
                },
              },
            ],
      ruleDescription: 'Starts the VOD Orchestrator state machine when a source video is created in the source bucket.',
      roleDescription: 'EventBridge invocation role that starts the VOD Orchestrator state machine.',
      dlqSuppressionReason:
        'This queue is itself the dead-letter queue for the S3 -> EventBridge -> Orchestrator rule target; a dead-letter queue does not require its own dead-letter queue.',
    });
  }
}
