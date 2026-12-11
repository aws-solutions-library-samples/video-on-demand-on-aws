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
 * Deployment modes (level 1 `foundation`, level 2+ `full`), the capability table (which level each deploy-time
 * setting needs and its level 1 default) and the capabilities the core stack publishes at `/<stack>/Capabilities`.
 * The core stack's synth validation (`assertCapabilitiesForMode`) reads the table; keep the README matrix and
 * the wizards' level 2+ key lists (`deployment/lib/levels.sh`, `scripts/configure.sh`) in step with it by hand.
 */
import { ContextReader, VodContextError, coerceEnum, contextKeyToEnvVar, readContextValue } from './context';

/** How the core stack runs its workflow: level 1 (`foundation`) or level 2+ (`full`). */
export type DeploymentMode = 'full' | 'foundation';

export const DEPLOYMENT_MODES: readonly DeploymentMode[] = ['full', 'foundation'];

/** Default deployment mode (level 2, VOD on AWS). */
export const DEFAULT_DEPLOYMENT_MODE: DeploymentMode = 'full';

/** Feature level number. */
export type Level = 1 | 2 | 3 | 4;

export interface Capability {
  /** CDK context key (camelCase). */
  readonly key: string;
  /** The `.env` key (UPPER_SNAKE). */
  readonly envKey: string;
  /** Lowest level that supports it. */
  readonly minLevel: Level;
  /** The only value accepted at level 1 (`foundation`), as the string the parser accepts. */
  readonly defaultFoundation: string;
}

function cap(key: string, minLevel: Level, defaultFoundation: string): Capability {
  return { key, envKey: contextKeyToEnvVar(key), minLevel, defaultFoundation };
}

/**
 * Settings that need more than level 1. Every other core key (email, stackName, enableSns, priceClass,
 * geoRestriction, wafWebAclArn, domainName, certificateArn, destinationRetentionDays, uploadCorsOrigins)
 * works at every level.
 */
export const CAPABILITIES: readonly Capability[] = [
  cap('thumbnailsProfile', 2, 'OFF'),
  cap('enableSqs', 2, 'false'),
  cap('archiveSource', 2, 'NONE'),
  cap('uploadSuffixAllowlist', 2, 'ON'),
  cap('packagingProfile', 3, 'OFF'),
  cap('adMarkersProfile', 3, 'OFF'),
  cap('captionsProfile', 3, 'OFF'),
  cap('perFrameMetrics', 3, 'OFF'),
  cap('vodExtensions', 4, ''),
];

/** Read and validate `deploymentMode` (`.env` `DEPLOYMENT_MODE`); default `full`. */
export function parseDeploymentMode(reader: ContextReader): DeploymentMode {
  const value = readContextValue(reader, 'deploymentMode');
  return coerceEnum(
    typeof value === 'string' ? value.trim().toLowerCase() : value,
    'deploymentMode',
    DEPLOYMENT_MODES,
    DEFAULT_DEPLOYMENT_MODE,
  );
}

/** Normalize a raw context value for comparison with a capability default. */
function normalize(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return value.map(String).join(',').trim();
  return String(value).trim();
}

/**
 * At level 1 (`foundation`), throw for any capability above level 1 that is set to something other than
 * its level 1 default, naming the fix. Values equal to the default are accepted, so a `.env` that keeps
 * the defaults never trips it.
 */
export function assertCapabilitiesForMode(reader: ContextReader, mode: DeploymentMode): void {
  if (mode !== 'foundation') return;
  for (const c of CAPABILITIES) {
    if (c.minLevel <= 1) continue;
    const value = readContextValue(reader, c.key);
    if (value === undefined) continue;
    const v = normalize(value);
    const ok = c.key === 'enableSqs' ? v.toLowerCase() === c.defaultFoundation : v === c.defaultFoundation;
    if (!ok) {
      const accepted = c.defaultFoundation === '' ? 'leave it unset' : `leave it unset or set ${c.defaultFoundation}`;
      throw new VodContextError(
        `${c.key}=${v} needs level 2 or above: set DEPLOYMENT_MODE=full to enable ${c.key}, or at level 1 ${accepted}.`,
      );
    }
  }
}

/** What a deployed core stack provides; published as `/<stack>/Capabilities` for the Operator CMS. */
export interface CoreCapabilities {
  readonly level: Level;
  readonly deploymentMode: DeploymentMode;
  readonly thumbnails: boolean;
  readonly packaging: boolean;
  readonly captions: boolean;
  readonly adMarkers: boolean;
  readonly perFrameMetrics: boolean;
  readonly extensions: readonly string[];
}

/** Inputs to {@link describeCapabilities}: the parsed core context's toggles. */
export interface CapabilityFlags {
  readonly thumbnails: boolean;
  readonly packaging: boolean;
  readonly captions: boolean;
  readonly adMarkers: boolean;
  readonly perFrameMetrics: boolean;
  readonly extensions: readonly string[];
}

/**
 * The core stack's effective level and capabilities. Level 1 for `foundation`; otherwise 4 with any extension,
 * 3 with any level 3 feature flag, else 2. Level 1 never provides level 2+ capabilities. `level` counts only what
 * the core stack itself builds: companion modules (WAF, SSAI) are separate stacks the core cannot see (the WAF
 * also attaches at level 1), so they do not raise it.
 */
export function describeCapabilities(mode: DeploymentMode, flags: CapabilityFlags): CoreCapabilities {
  const foundation = mode === 'foundation';
  const packaging = !foundation && flags.packaging;
  const captions = !foundation && flags.captions;
  const adMarkers = !foundation && flags.adMarkers;
  const perFrameMetrics = !foundation && flags.perFrameMetrics;
  const extensions = foundation ? [] : [...flags.extensions];
  const level: Level = foundation
    ? 1
    : extensions.length > 0
      ? 4
      : packaging || captions || adMarkers || perFrameMetrics
        ? 3
        : 2;
  return {
    level,
    deploymentMode: mode,
    thumbnails: !foundation && flags.thumbnails,
    packaging,
    captions,
    adMarkers,
    perFrameMetrics,
    extensions,
  };
}

/** {@link CoreCapabilities} as a deterministic JSON string (fixed key order), for the SSM parameter. */
export function capabilitiesJson(c: CoreCapabilities): string {
  return JSON.stringify({
    level: c.level,
    deploymentMode: c.deploymentMode,
    thumbnails: c.thumbnails,
    packaging: c.packaging,
    captions: c.captions,
    adMarkers: c.adMarkers,
    perFrameMetrics: c.perFrameMetrics,
    extensions: [...c.extensions],
  });
}
