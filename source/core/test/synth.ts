/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared test helper: build + synthesize the core stack for a context (with the cdk-nag `AwsSolutionsChecks`
 * aspect, exactly as `bin/vod.ts` applies it) and memoize the `Template` / `Annotations` per context, so a test
 * file synthesizes each combination once however many tests read it. `email` defaults to `ci@example.com`.
 * A context that fails validation throws (nothing is cached), so `expect(() => synthWith(...)).toThrow()` works.
 */

import * as cdk from 'aws-cdk-lib';
import { Annotations, Template } from 'aws-cdk-lib/assertions';
import { AwsSolutionsChecks } from 'cdk-nag';
import { VideoOnDemand } from '../lib/vod-stack';

export interface Synthesized {
  readonly template: Template;
  readonly annotations: Annotations;
}

const cache = new Map<string, Synthesized>();

export function synthWith(context: Record<string, unknown> = {}): Synthesized {
  const key = JSON.stringify(context);
  let hit = cache.get(key);
  if (!hit) {
    const app = new cdk.App({ context: { email: 'ci@example.com', ...context } });
    const stack = new VideoOnDemand(app, 'VideoOnDemand');
    cdk.Aspects.of(stack).add(new AwsSolutionsChecks({ verbose: true }));
    hit = { template: Template.fromStack(stack), annotations: Annotations.fromStack(stack) };
    cache.set(key, hit);
  }
  return hit;
}
