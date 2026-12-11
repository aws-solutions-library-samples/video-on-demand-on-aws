/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 */
import { describe, expect, it } from 'vitest';
import { ALL_CAPABILITIES, levelLabel, resolveCapabilities } from './capabilities';
import type { CmsConfig, CoreCapabilities } from '../types';

const base: CmsConfig = {
  region: 'us-east-1',
  stackName: 'vod',
};

const level1: CoreCapabilities = {
  level: 1,
  deploymentMode: 'foundation',
  thumbnails: false,
  packaging: false,
  captions: false,
  adMarkers: false,
  perFrameMetrics: false,
  extensions: [],
};

describe('resolveCapabilities', () => {
  it('no config (unreachable /config) shows everything', () => {
    expect(resolveCapabilities(null)).toEqual(ALL_CAPABILITIES);
    expect(resolveCapabilities(undefined)).toEqual(ALL_CAPABILITIES);
  });

  it('an older core stack (no capabilities fields) shows everything', () => {
    const caps = resolveCapabilities(base);
    expect(caps).toEqual({ ...ALL_CAPABILITIES, stackName: base.stackName, region: base.region });
    expect(caps.level).toBeNull();
  });

  it('null capabilities with a known mode still shows everything but reports the level', () => {
    const caps = resolveCapabilities({ ...base, deploymentMode: 'foundation', level: null, capabilities: null });
    expect(caps.thumbnails && caps.captions && caps.adMarkers && caps.perFrameMetrics).toBe(true);
    expect(caps.level).toBe(1);
    expect(caps.known).toBe(false);
  });

  it('level 1 hides every feature flag and thumbnails', () => {
    const caps = resolveCapabilities({ ...base, deploymentMode: 'foundation', level: 1, capabilities: level1 });
    expect(caps).toMatchObject({
      level: 1,
      deploymentMode: 'foundation',
      thumbnails: false,
      packaging: false,
      captions: false,
      adMarkers: false,
      perFrameMetrics: false,
      known: true,
    });
  });

  it('level 3 with captions on shows captions only among the feature flags', () => {
    const caps = resolveCapabilities({
      ...base,
      deploymentMode: 'full',
      level: 3,
      capabilities: { ...level1, level: 3, deploymentMode: 'full', thumbnails: true, captions: true },
    });
    expect(caps).toMatchObject({ level: 3, thumbnails: true, captions: true, adMarkers: false, perFrameMetrics: false });
  });

  it('falls back to the capabilities block for level and mode', () => {
    const caps = resolveCapabilities({ ...base, capabilities: { ...level1, level: 2, deploymentMode: 'full', thumbnails: true } });
    expect(caps.level).toBe(2);
    expect(caps.deploymentMode).toBe('full');
  });
});

describe('levelLabel', () => {
  it('names the four levels', () => {
    expect(levelLabel(1)).toBe('Level 1: VOD Foundation');
    expect(levelLabel(2)).toBe('Level 2: VOD on AWS');
    expect(levelLabel(3)).toBe('Level 3: Feature flags');
    expect(levelLabel(4)).toBe('Level 4: Extensions');
  });

  it('unknown level = null', () => {
    expect(levelLabel(null)).toBeNull();
    expect(levelLabel(undefined)).toBeNull();
  });
});
