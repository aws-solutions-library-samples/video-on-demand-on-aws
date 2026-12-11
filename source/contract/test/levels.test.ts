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

import {
  CAPABILITIES,
  capabilitiesJson,
  describeCapabilities,
  VodContextError,
  assertCapabilitiesForMode,
  parseDeploymentMode,
} from '../src';

const reader = (ctx: Record<string, unknown>) => ({ tryGetContext: (k: string) => ctx[k] });

describe('describeCapabilities', () => {
  const off = { thumbnails: true, packaging: false, captions: false, adMarkers: false, perFrameMetrics: false, extensions: [] };
  test('foundation is level 1 with nothing on', () => {
    expect(describeCapabilities('foundation', { ...off, captions: true, extensions: ['x'] })).toEqual({
      level: 1, deploymentMode: 'foundation', thumbnails: false, packaging: false, captions: false,
      adMarkers: false, perFrameMetrics: false, extensions: [],
    });
  });
  test('full with no feature flags is level 2', () => {
    expect(describeCapabilities('full', off).level).toBe(2);
  });
  test.each(['packaging', 'captions', 'adMarkers', 'perFrameMetrics'] as const)('full with %s is level 3', (k) => {
    expect(describeCapabilities('full', { ...off, [k]: true }).level).toBe(3);
  });
  test('any extension is level 4', () => {
    expect(describeCapabilities('full', { ...off, captions: true, extensions: ['alpha'] }).level).toBe(4);
  });
  test('JSON has a fixed key order', () => {
    expect(capabilitiesJson(describeCapabilities('full', off))).toBe(
      '{"level":2,"deploymentMode":"full","thumbnails":true,"packaging":false,"captions":false,' +
        '"adMarkers":false,"perFrameMetrics":false,"extensions":[]}',
    );
  });
});

describe('parseDeploymentMode', () => {
  test('defaults to full', () => {
    expect(parseDeploymentMode(reader({}))).toBe('full');
  });
  test('accepts foundation, case-insensitive', () => {
    expect(parseDeploymentMode(reader({ deploymentMode: 'Foundation' }))).toBe('foundation');
  });
  test('rejects anything else', () => {
    expect(() => parseDeploymentMode(reader({ deploymentMode: 'lite' }))).toThrow(VodContextError);
  });
});

describe('CAPABILITIES', () => {
  test('placement of each setting', () => {
    const byKey = Object.fromEntries(CAPABILITIES.map((c) => [c.key, c.minLevel]));
    expect(byKey).toEqual({
      thumbnailsProfile: 2,
      enableSqs: 2,
      archiveSource: 2,
      uploadSuffixAllowlist: 2,
      packagingProfile: 3,
      adMarkersProfile: 3,
      captionsProfile: 3,
      perFrameMetrics: 3,
      vodExtensions: 4,
    });
  });
  test('env keys are UPPER_SNAKE', () => {
    expect(CAPABILITIES.find((c) => c.key === 'perFrameMetrics')?.envKey).toBe('PER_FRAME_METRICS');
  });
});

describe('assertCapabilitiesForMode', () => {
  test('full accepts everything', () => {
    expect(() => assertCapabilitiesForMode(reader({ captionsProfile: 'ON' }), 'full')).not.toThrow();
  });
  test('foundation accepts level 1 defaults and unset keys', () => {
    expect(() =>
      assertCapabilitiesForMode(
        reader({ thumbnailsProfile: 'OFF', enableSqs: 'false', archiveSource: 'NONE', packagingProfile: 'OFF' }),
        'foundation',
      ),
    ).not.toThrow();
  });
  test.each([
    ['captionsProfile', 'ON'],
    ['thumbnailsProfile', 'ON'],
    ['enableSqs', 'true'],
    ['archiveSource', 'GLACIER'],
    ['vodExtensions', 'acme'],
  ])('foundation rejects %s=%s and names the fix', (key, value) => {
    expect(() => assertCapabilitiesForMode(reader({ [key]: value }), 'foundation')).toThrow(
      `set DEPLOYMENT_MODE=full to enable ${key}`,
    );
  });
});
