#!/usr/bin/env node
/*********************************************************************************************************************
 *  Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.                                                *
 *  Licensed under the Apache License, Version 2.0 (the "License"). You may not use this file except in compliance    *
 *  with the License. A copy of the License is located at http://www.apache.org/licenses/LICENSE-2.0                  *
 *  or in the 'license' file accompanying this file. This file is distributed on an 'AS IS' BASIS, WITHOUT WARRANTIES *
 *  OR CONDITIONS OF ANY KIND, express or implied. See the License for the specific language governing permissions    *
 *  and limitations under the License.                                                                                *
 *********************************************************************************************************************/

/**
 * Operator CMS add-on (optional companion stack for any level), deployed as a SINGLE
 * stack named `<vodStackName>-cms` (e.g. `VideoOnDemand-cms`) — a suffix of the parent VOD stack.
 *
 * This is NOT part of the core stack (`source/core`). It stands up Cognito auth, an
 * authenticated API that reads the VOD stack's SSM discovery params + DynamoDB job table, and
 * CloudFront/S3 hosting for the SPA. Because it is a separate app, a Lambda-backed API here does not
 * affect the core stack's 0-Lambda / cdk-nag zero-findings invariants — this companion carries its own posture.
 *
 * Deploy-time settings come from the repo-root `.env` (see `.env.example`), like the core and WAF apps; an
 * explicit `-c key=value` wins over `.env` (see `withEnvFallback` in @vod/contract):
 *   -c vodStackName=VideoOnDemand    the VOD stack whose /<name>/ SSM params to read; also the
 *                                    cms stack name prefix -> `<vodStackName>-cms` (default "VideoOnDemand")
 *   -c appName=vod-cms               resource name prefix (default "vod-cms")
 *   -c environment=dev|staging|prod  removal policy (prod => RETAIN)  (default "dev"; deploy-all.sh passes
 *                                    CMS_ENVIRONMENT, default prod)
 *   cmsMfa (CMS_MFA), cmsAllowLocalhost (CMS_ALLOW_LOCALHOST), vodExtensions (VOD_EXTENSIONS) and each
 *   installed extension's own keys.
 *   packagingProfile (PACKAGING_PROFILE) and perFrameMetrics (PER_FRAME_METRICS): MUST match the VOD stack.
 *                                    Both ON wires the quality-metrics rescue Lambda + EventBridge rule + the
 *                                    `/${vodStackName}/IntermediateBucket` SSM read. This is a synth-time
 *                                    flag (not an auto-detected lookup) because a CloudFormation cross-stack
 *                                    SSM reference hard-fails synth/deploy if the parameter doesn't exist,
 *                                    which it won't when the VOD stack's packagingProfile is OFF.
 *
 * Extensions under `backend/extensions/` (see lib/extensions.ts) read their own context keys.
 */
import * as dotenv from 'dotenv';
import * as cdk from 'aws-cdk-lib';
import { Aspects } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { DEFAULT_VOD_STACK_NAME, deployEnvPath, withEnvFallback } from '@vod/contract';
import { CmsStack } from '../lib/cms-stack';
import { loadCmsExtensions } from '../lib/extensions';

// The solution's deploy config is the repo-root `.env`; dotenv does not override already-set vars.
const envFile = deployEnvPath(__dirname);
if (envFile) {
  dotenv.config({ path: envFile, quiet: true });
}

const app = new cdk.App();

// Every key the stack (or an installed extension) reads from context falls back to its UPPER_SNAKE `.env`
// var. Copy those into the app context up front, so the stack and extensions read one place; an explicit
// `-c` value is already set and is kept.
const extensions = loadCmsExtensions();
const reader = withEnvFallback(app.node);
for (const key of ['cmsMfa', 'cmsAllowLocalhost', 'vodExtensions', 'packagingProfile', 'perFrameMetrics', ...extensions.flatMap((e) => e.contextKeys ?? [])]) {
  if (app.node.tryGetContext(key) !== undefined) continue;
  const value = reader.tryGetContext(key);
  if (value !== undefined && value !== '') app.node.setContext(key, value);
}
const onOff = (key: string): 'OFF' | 'ON' => (String(app.node.tryGetContext(key) ?? 'OFF').trim().toUpperCase() === 'ON' ? 'ON' : 'OFF');

const appName = (app.node.tryGetContext('appName') as string) ?? 'vod-cms';
const environment = (app.node.tryGetContext('environment') as string) ?? 'dev';
const vodStackName = (app.node.tryGetContext('vodStackName') as string) ?? DEFAULT_VOD_STACK_NAME;

const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION };

new CmsStack(app, `${vodStackName}-cms`, {
  env,
  appName,
  environment,
  vodStackName,
  packagingProfile: onOff('packagingProfile'),
  perFrameMetrics: onOff('perFrameMetrics'),
  extensions,
});

// This companion app manages its own security posture (documented prototype suppressions live in
// the stack). It is intentionally independent of the VOD stack's zero-findings gate.
Aspects.of(app).add(new AwsSolutionsChecks({ verbose: true }));

app.synth();
