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
 * FoundationWorkflowConstruct — the level 1 (VOD Foundation) workflow of the core stack: ONE native-
 * integration state machine (`<stack>-transcode`) started by the S3 -> EventBridge rule. It probes the
 * source, picks the sd|hd|uhd tier, runs one CMAF (HLS + DASH) MediaConvert job and records the asset on
 * the shared DynamoDB table with the same item shape as level 2, so a step up keeps every asset.
 *
 * It reuses the storage, notifications, delivery and MediaConvert constructs and the shared helpers in
 * `./workflow-shared.ts`, so its IAM is the same least-privilege shape as the level 2 roles.
 */

import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';

import { composeFoundationAsl } from '../asl';
import { WorkflowConstructProps } from './interfaces';
import {
  MEDIACONVERT_SYNC_RULE,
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

export class FoundationWorkflowConstruct extends Construct {
  public readonly transcodeSm: sfn.StateMachine;
  public readonly transcodeSmArn: string;
  public readonly trigger: TriggerRule;

  constructor(scope: Construct, id: string, props: WorkflowConstructProps) {
    super(scope, id);
    const { context, storage, notifications, delivery, media } = props;

    const role = new iam.Role(this, 'TranscodeStateMachineRole', {
      assumedBy: stateMachinePrincipal(this, 'transcode'),
      description: 'Execution role for the VOD Foundation (level 1) transcode state machine (native integrations).',
    });
    // Probe: MediaConvert Probe supports no resource-level permissions, so resource must be "*".
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({ effect: iam.Effect.ALLOW, actions: ['mediaconvert:Probe'], resources: ['*'] }),
    );
    // Probe reads the source object with the caller's credentials.
    storage.grantSourceRead(role);
    // Encode {SD,HD,UHD}: mediaconvert:createJob.sync (CreateJob/TagResource, tag-scoped GetJob/CancelJob, PassRole).
    grantMediaConvertJobs(this, role, media.roleArn);
    grantSyncRule(this, role, MEDIACONVERT_SYNC_RULE);
    // Record Started: dynamodb:putItem. Record Ingest/Encoding/Complete/Failure: dynamodb:updateItem.
    storage.grantTablePut(role);
    storage.grantTableUpdate(role);
    // Notify Success / Notify Failure: native sns:publish (+ aws/sns KMS).
    notifications.topic.grantPublish(role);
    grantManagedKeyUsage(this, role, 'sns');

    this.transcodeSm = new sfn.StateMachine(this, 'TranscodeStateMachine', {
      stateMachineName: `${cdk.Aws.STACK_NAME}-transcode`,
      role,
      definitionBody: sfn.DefinitionBody.fromString(JSON.stringify(composeFoundationAsl())),
      definitionSubstitutions: {
        STACK_NAME: cdk.Aws.STACK_NAME,
        ENABLE_SNS: context.enableSns,
        DYNAMODB_TABLE: storage.table.tableName,
        SNS_TOPIC_ARN: notifications.topic.topicArn,
        DESTINATION_BUCKET: storage.destinationBucket.bucketName,
        CLOUDFRONT_DOMAIN: delivery.distributionDomainName,
        MEDIACONVERT_ROLE_ARN: media.roleArn,
        MEDIACONVERT_QUEUE_ARN: media.queueArn,
      },
      logs: buildLogging(this, 'Transcode'),
      tracingEnabled: true,
    });
    this.transcodeSmArn = this.transcodeSm.stateMachineArn;
    suppressRoleIam5(role, [
      'mediaconvert:Probe requires resource "*" — the Probe API supports no resource-level permissions.',
      'mediaconvert:CreateJob/TagResource are scoped to this account/region MediaConvert resources (arn:...:mediaconvert:...:*) because CreateJob references queue/preset/template sub-resources not known at synth and TagResource targets the runtime-generated job id.',
      'mediaconvert:GetJob/CancelJob are scoped to jobs/* (job ids are runtime-generated) and further constrained by the aws:ResourceTag/SolutionId=SO9674 resource-tag condition.',
      'kms:GenerateDataKey/kms:Decrypt on the aws/sns AWS-managed key: its ARN is unknown at synth, so scoped to account keys constrained by kms:ViaService=sns.',
      's3:GetObject is scoped to source-bucket objects (source/*), an object-key wildcard mandated by the S3 read API.',
      'logs vended-delivery (logs:*LogDelivery/PutResourcePolicy/Describe*) and xray:Put*/Get* are auto-added by the StateMachine construct and require resource "*".',
    ]);

    // Only video files start a level 1 workflow (Foundation v2 behaviour): sidecars and other objects are ignored.
    this.trigger = buildTriggerRule(this, {
      idPrefix: 'Transcode',
      target: this.transcodeSm,
      storage,
      keyFilter: videoSuffixKeyFilter(),
      ruleDescription: 'Starts the VOD Foundation transcode state machine when a source video is created in the source bucket.',
      roleDescription: 'EventBridge invocation role that starts the VOD Foundation transcode state machine.',
      dlqSuppressionReason:
        'This queue is itself the dead-letter queue for the S3 -> EventBridge -> transcode rule target; a dead-letter queue does not require its own dead-letter queue.',
    });
  }
}
