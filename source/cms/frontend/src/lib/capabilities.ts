/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * What the VOD core stack provides, resolved from `GET /config`. It gates upload options and workflow docs;
 * per-asset panels (poster, scrub thumbnails, metrics, ad breaks) follow the asset's own data, so assets made
 * at another level keep their outputs. A missing config or capabilities block (an older core stack,
 * or /config unreachable) resolves to "everything on", so the console never hides a working feature.
 */
import type { CmsConfig } from '../types';

/** A UI-gating capability of the core stack. */
export type CapabilityName = 'thumbnails' | 'packaging' | 'captions' | 'adMarkers' | 'perFrameMetrics';

export interface ResolvedCapabilities {
  /** Core feature level (1-4), or null when the core stack does not report it. */
  level: number | null;
  deploymentMode: 'full' | 'foundation' | null;
  thumbnails: boolean;
  packaging: boolean;
  captions: boolean;
  adMarkers: boolean;
  perFrameMetrics: boolean;
  /** True when the core stack reported its capabilities (false = older core, everything shown). */
  known: boolean;
  /** The core stack and Region this console operates, or null until `GET /config` is read. */
  stackName: string | null;
  region: string | null;
}

/** The four feature levels, by number (level names from the README and AGENTS.md; `minLevel` in source/contract `CAPABILITIES` uses the same numbers). */
export const LEVEL_NAMES: Readonly<Record<number, string>> = {
  1: 'VOD Foundation',
  2: 'VOD on AWS',
  3: 'Feature flags',
  4: 'Extensions',
};

/** Everything on: the fallback for an older core stack or an unreachable /config. */
export const ALL_CAPABILITIES: ResolvedCapabilities = {
  level: null,
  deploymentMode: null,
  thumbnails: true,
  packaging: true,
  captions: true,
  adMarkers: true,
  perFrameMetrics: true,
  known: false,
  stackName: null,
  region: null,
};

/** Resolve the console's capabilities from `GET /config` (null = unknown = show everything). */
export function resolveCapabilities(config: CmsConfig | null | undefined): ResolvedCapabilities {
  const caps = config?.capabilities;
  const deploymentMode = config?.deploymentMode ?? caps?.deploymentMode ?? null;
  const level =
    config?.level ?? caps?.level ?? (deploymentMode === 'foundation' ? 1 : deploymentMode === 'full' ? 2 : null);
  const stackName = config?.stackName ?? null;
  const region = config?.region ?? null;
  if (!caps) return { ...ALL_CAPABILITIES, level, deploymentMode, stackName, region };
  return {
    level,
    deploymentMode,
    stackName,
    region,
    thumbnails: caps.thumbnails === true,
    packaging: caps.packaging === true,
    captions: caps.captions === true,
    adMarkers: caps.adMarkers === true,
    perFrameMetrics: caps.perFrameMetrics === true,
    known: true,
  };
}

/** "Level 1: VOD Foundation", or null when the level is unknown. */
export function levelLabel(level: number | null | undefined): string | null {
  if (level == null) return null;
  const name = LEVEL_NAMES[level];
  return name ? `Level ${level}: ${name}` : `Level ${level}`;
}
