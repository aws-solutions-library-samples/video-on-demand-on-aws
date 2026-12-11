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
 * Behaviour every level gets (level 1 transcode and level 2+ Orchestrator alike): alarms, the trigger
 * DLQ alarm and retry policy, the upload-event replay archive, error-response cache TTLs, retained
 * workflow logs and the mode-neutral WorkflowStateMachineArn discovery param.
 */

import * as fs from 'fs';
import * as path from 'path';
import { VIDEO_SUFFIXES } from '../lib/constructs/workflow-shared';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { synthWith } from './synth';

const modes: [string, Template][] = [
  ['level 1 (foundation)', synthWith({ deploymentMode: 'foundation' }).template],
  ['level 2 (full)', synthWith({}).template],
];

describe.each(modes)('%s', (_name, template) => {
  test('entry machine alarms on failed, timed-out, throttled and aborted executions, to SNS', () => {
    for (const suffix of ['ExecutionsFailed', 'ExecutionsTimedOut', 'ExecutionThrottled', 'ExecutionsAborted']) {
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: { 'Fn::Join': ['', [{ Ref: 'AWS::StackName' }, Match.stringLikeRegexp(`-${suffix}$`)]] },
        AlarmActions: [{ Ref: Match.stringLikeRegexp('NotificationsTopic') }],
      });
    }
  });

  test('alarm when an upload fails to start a workflow (trigger DLQ not empty)', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'ApproximateNumberOfMessagesVisible',
      Namespace: 'AWS/SQS',
      Statistic: 'Maximum',
      AlarmActions: [{ Ref: Match.stringLikeRegexp('NotificationsTopic') }],
    });
  });

  test('trigger target retries for 2 hours before the DLQ', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      Targets: [Match.objectLike({ RetryPolicy: { MaximumEventAgeInSeconds: 7200 } })],
    });
  });
});

describe.each(modes)('%s: replay archive', (_name, template) => {
  test('upload events for the source bucket are archived for 30 days', () => {
    template.hasResourceProperties('AWS::Events::Archive', {
      RetentionDays: 30,
      EventPattern: Match.objectLike({ source: ['aws.s3'], 'detail-type': ['Object Created'] }),
    });
  });
});

describe.each(modes)('%s: CloudFront error caching', (_name, template) => {
  test('errors are cached briefly (403/500 for 1 s, others for 10 s)', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CustomErrorResponses: Match.arrayWith([
          { ErrorCode: 403, ErrorCachingMinTTL: 1 },
          { ErrorCode: 500, ErrorCachingMinTTL: 1 },
          { ErrorCode: 503, ErrorCachingMinTTL: 10 },
        ]),
      }),
    });
  });
});

describe.each(modes)('%s: workflow logs', (_name, template) => {
  test('state-machine log groups are retained (survive a mode change)', () => {
    const groups = Object.values(template.findResources('AWS::Logs::LogGroup')) as any[];
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      expect(g.DeletionPolicy).toBe('Retain');
      expect(g.Properties.RetentionInDays).toBe(365);
    }
  });
});

describe('upload-suffix allowlist (uploadSuffixAllowlist)', () => {
  const triggerKeys = (t: Template) => {
    const rules = Object.values(t.findResources('AWS::Events::Rule')) as any[];
    return rules.find((r) => r.Properties.EventPattern?.source?.[0] === 'aws.s3').Properties.EventPattern.detail.object.key;
  };

  test('level 2 default keeps the sidecar exclusion list', () => {
    expect(triggerKeys(modes[1][1])).toEqual([{ 'anything-but': { suffix: ['.esam.xml', '.json'] } }]);
  });

  test('level 2 with uploadSuffixAllowlist=ON starts only on video suffixes', () => {
    const keys = triggerKeys(synthWith({ uploadSuffixAllowlist: 'ON' }).template);
    expect(keys).toEqual(expect.arrayContaining([{ suffix: { 'equals-ignore-case': '.mp4' } }, { suffix: { 'equals-ignore-case': '.mxf' } }]));
    expect(keys.every((k: object) => 'suffix' in k)).toBe(true);
  });

  test('level 1 always uses the allowlist and rejects turning it off', () => {
    expect(triggerKeys(modes[0][1])).toEqual(expect.arrayContaining([{ suffix: { 'equals-ignore-case': '.mov' } }]));
    expect(() => synthWith({ deploymentMode: 'foundation', uploadSuffixAllowlist: 'OFF' })).toThrow(
      'set DEPLOYMENT_MODE=full to enable uploadSuffixAllowlist',
    );
  });

  test('every suffix the Operator CMS upload page accepts starts a workflow under the allowlist', () => {
    const upload = fs.readFileSync(path.join(__dirname, '../../cms/frontend/src/pages/Upload.tsx'), 'utf8');
    const accept = /const ACCEPT = '([^']+)'/.exec(upload)?.[1];
    expect(accept).toBeDefined();
    const suffixes = accept!.split(',').filter((s) => s.startsWith('.'));
    expect(suffixes.length).toBeGreaterThan(0);
    for (const s of suffixes) expect(VIDEO_SUFFIXES).toContain(s);
  });
});

describe.each(modes)('%s: discovery', (_name, template) => {
  test('publishes /<stack>/WorkflowStateMachineArn', () => {
    const names = Object.values(template.findResources('AWS::SSM::Parameter')).map((r: any) => JSON.stringify(r.Properties.Name));
    expect(names.some((n) => n.includes('/WorkflowStateMachineArn'))).toBe(true);
  });
});

describe('DeploymentMode and Capabilities discovery params (every level)', () => {
  function ssmValue(template: Template, key: string): unknown {
    const params = Object.values(template.findResources('AWS::SSM::Parameter')) as { Properties: { Name: unknown; Value: unknown } }[];
    const match = params.filter((p) => JSON.stringify(p.Properties.Name).includes(`/${key}"`));
    expect(match).toHaveLength(1);
    return match[0].Properties.Value;
  }
  const base = { thumbnails: true, packaging: false, captions: false, adMarkers: false, perFrameMetrics: false, extensions: [] };

  test.each([
    ['level 1 (foundation)', { deploymentMode: 'foundation' }, 'foundation',
      { ...base, level: 1, deploymentMode: 'foundation', thumbnails: false }],
    ['level 2 (default)', {}, 'full', { ...base, level: 2, deploymentMode: 'full' }],
    ['level 3 (captions)', { captionsProfile: 'ON' }, 'full', { ...base, level: 3, deploymentMode: 'full', captions: true }],
  ])('%s', (_name, context, mode, capabilities) => {
    const { template } = synthWith(context);
    expect(ssmValue(template, 'DeploymentMode')).toBe(mode);
    const json = ssmValue(template, 'Capabilities') as string;
    expect(JSON.parse(json)).toEqual(capabilities);
    expect(Object.keys(JSON.parse(json))).toEqual([
      'level', 'deploymentMode', 'thumbnails', 'packaging', 'captions', 'adMarkers', 'perFrameMetrics', 'extensions',
    ]);
  });
});
