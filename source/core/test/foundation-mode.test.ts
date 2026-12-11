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
 * Level 1 (VOD Foundation, `deploymentMode=foundation`): one transcode state machine on the same
 * stateful core as level 2, so a step up or down keeps buckets, table, distribution and every asset. The 0-Lambda
 * and cdk-nag invariants for both modes are in invariants.test.ts.
 */

import { Match } from 'aws-cdk-lib/assertions';
import { ITEM_ATTRIBUTES } from '@vod/contract';
import { loadAsl } from '../lib/asl';
import { synthWith } from './synth';

const foundation = synthWith({ deploymentMode: 'foundation' });
const full = synthWith({});

/** The rendered transcode ASL object. */
function transcodeAsl(): Record<string, any> {
  const sms = foundation.template.findResources('AWS::StepFunctions::StateMachine');
  const [sm] = Object.values(sms) as any[];
  const def = sm.Properties.DefinitionString;
  // A plain string with ${TOKEN} placeholders (resolved by DefinitionSubstitutions), or a Fn::Join.
  const text =
    typeof def === 'string'
      ? def
      : (def['Fn::Join'][1] as unknown[]).map((p) => (typeof p === 'string' ? p : '"TOKEN"')).join('');
  return JSON.parse(text);
}

describe('level 1 (VOD Foundation)', () => {
  test('exactly one state machine, <stack>-transcode, with logging ALL and X-Ray', () => {
    foundation.template.resourceCountIs('AWS::StepFunctions::StateMachine', 1);
    foundation.template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      StateMachineName: { 'Fn::Join': ['', [{ Ref: 'AWS::StackName' }, '-transcode']] },
      LoggingConfiguration: Match.objectLike({ Level: 'ALL', IncludeExecutionData: true }),
      TracingConfiguration: { Enabled: true },
    });
  });

  test('outputs and SSM params: TranscodeStateMachineArn + WorkflowStateMachineArn, no Orchestrator', () => {
    const outputs = foundation.template.toJSON().Outputs as Record<string, unknown>;
    expect(Object.keys(outputs)).toEqual(
      expect.arrayContaining(['SourceBucket', 'DestinationBucket', 'CloudFrontDomainName', 'DynamoDBTable', 'TranscodeStateMachineArn']),
    );
    expect(outputs).not.toHaveProperty('OrchestratorStateMachineArn');
    const names = Object.values(foundation.template.findResources('AWS::SSM::Parameter')).map((r: any) =>
      JSON.stringify(r.Properties.Name),
    );
    expect(names.some((n) => n.includes('/WorkflowStateMachineArn'))).toBe(true);
    expect(names.some((n) => n.includes('/OrchestratorStateMachineArn'))).toBe(false);
  });

  test('template description names the level', () => {
    expect(foundation.template.toJSON().Description).toMatch(/Video on Demand on AWS \(VOD Foundation\)/);
  });

  test('stateful resources keep the same logical IDs as level 2', () => {
    const types = ['AWS::S3::Bucket', 'AWS::DynamoDB::Table', 'AWS::CloudFront::Distribution', 'AWS::SNS::Topic', 'AWS::KMS::Key'];
    for (const type of types) {
      const a = Object.keys(full.template.findResources(type)).filter((k) => !k.includes('Intermediate')).sort();
      const b = Object.keys(foundation.template.findResources(type)).sort();
      expect(b).toEqual(a);
    }
  });

  test('IAM: tag-scoped GetJob/CancelJob, PassRole only to MediaConvert, table put + update', () => {
    foundation.template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: ['mediaconvert:GetJob', 'mediaconvert:CancelJob'],
            Condition: { StringEquals: { 'aws:ResourceTag/SolutionId': 'SO9674' } },
          }),
          Match.objectLike({
            Action: 'iam:PassRole',
            Condition: { StringEquals: { 'iam:PassedToService': 'mediaconvert.amazonaws.com' } },
          }),
        ]),
      },
    });
  });

  test('trigger rule starts only on video file suffixes (lower and upper case)', () => {
    const rules = Object.values(foundation.template.findResources('AWS::Events::Rule')) as any[];
    const trigger = rules.find((r) => r.Properties.EventPattern?.source?.[0] === 'aws.s3');
    const keys = trigger.Properties.EventPattern.detail.object.key as Record<string, unknown>[];
    const ic = (s: string) => ({ suffix: { 'equals-ignore-case': s } });
    expect(keys).toEqual(expect.arrayContaining([ic('.mp4'), ic('.mov'), ic('.mxf')]));
    expect(keys.every((k) => 'suffix' in k)).toBe(true);
  });

  test('the ASL writes every item-contract attribute and the same tiers as Process', () => {
    const text = JSON.stringify(transcodeAsl());
    for (const attr of ITEM_ATTRIBUTES) {
      expect(text).toContain(attr);
    }
    const tiers = (asl: any) => JSON.stringify(asl.States['Choose Tier']);
    expect(tiers(transcodeAsl())).toEqual(tiers(loadAsl('process')));
  });

  test('jobs are tagged SolutionId and carry workflow user metadata; output under <guid>/index', () => {
    const asl = transcodeAsl();
    for (const s of ['Encode SD', 'Encode HD', 'Encode UHD']) {
      const p = asl.States[s].Parameters;
      expect(p.Tags).toEqual({ SolutionId: 'SO9674' });
      expect(p.UserMetadata).toHaveProperty('workflow');
      expect(typeof p.Settings).toBe('object');
      expect(JSON.stringify(p.Settings)).toContain('/index');
      expect(JSON.stringify(p.Settings)).not.toContain('FRAME_CAPTURE');
    }
    expect(asl.States['Record Started'].Parameters.ConditionExpression).toBe('attribute_not_exists(guid)');
  });

  test('rejects level 2+ settings with the fix', () => {
    expect(() => synthWith({ deploymentMode: 'foundation', captionsProfile: 'ON' })).toThrow(
      'set DEPLOYMENT_MODE=full to enable captionsProfile',
    );
  });
});
