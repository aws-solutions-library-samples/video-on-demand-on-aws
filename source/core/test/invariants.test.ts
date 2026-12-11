/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The core stack's hard invariants, checked once per context combination: 0 `AWS::Lambda::Function`, 0
 * `Custom::S3BucketNotifications` (the S3 trigger is EventBridge-native), and cdk-nag `AwsSolutionsChecks`
 * with zero unsuppressed errors and warnings. Covers level 1, the level 2 defaults, every feature flag on
 * its own, the stacked compositions, and the delivery options that change nag findings (WAF, custom domain:
 * CFR4 is satisfied, not suppressed, once a custom certificate enforces TLS 1.2).
 */

import { Match } from 'aws-cdk-lib/assertions';
import { synthWith } from './synth';

const CERTIFICATE_ARN = 'arn:aws:acm:us-east-1:123456789012:certificate/11111111-2222-3333-4444-555555555555';
const WAF_ARN = 'arn:aws:wafv2:us-east-1:123456789012:global/webacl/streaming/abc';

const MATRIX: [string, Record<string, unknown>][] = [
  ['level 1 (foundation)', { deploymentMode: 'foundation' }],
  ['level 2 defaults', {}],
  ['level 2, thumbnails off', { thumbnailsProfile: 'OFF' }],
  ['level 2, thumbnails on', { thumbnailsProfile: 'ON' }],
  ['packaging', { packagingProfile: 'ON' }],
  ['ad markers', { adMarkersProfile: 'ON' }],
  ['captions', { captionsProfile: 'ON' }],
  ['per-frame metrics', { perFrameMetrics: 'ON' }],
  ['ad markers + packaging', { adMarkersProfile: 'ON', packagingProfile: 'ON' }],
  ['captions + ad markers + packaging (deepest compose)', { captionsProfile: 'ON', adMarkersProfile: 'ON', packagingProfile: 'ON' }],
  ['WAF WebACL', { wafWebAclArn: WAF_ARN }],
  ['custom domain', { domainName: 'video.example.com', certificateArn: CERTIFICATE_ARN }],
];

describe.each(MATRIX)('%s', (_name, context) => {
  test('0 Lambda functions and no bucket-notification custom resource', () => {
    const { template } = synthWith(context);
    template.resourceCountIs('AWS::Lambda::Function', 0);
    template.resourceCountIs('Custom::S3BucketNotifications', 0);
  });

  test('cdk-nag: zero unsuppressed AwsSolutions-* errors and warnings', () => {
    const { annotations } = synthWith(context);
    const errors = annotations.findError('*', Match.stringLikeRegexp('AwsSolutions-.*'));
    const warnings = annotations.findWarning('*', Match.stringLikeRegexp('AwsSolutions-.*'));
    expect(errors.map((e) => JSON.stringify(e.entry.data))).toEqual([]);
    expect(warnings.map((w) => JSON.stringify(w.entry.data))).toEqual([]);
  });
});
