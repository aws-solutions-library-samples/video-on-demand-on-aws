# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [7.3.0] - 2026-12-11

One repository now covers four feature levels (1 VOD Foundation, 2 VOD on AWS, 3 Feature flags,
4 Extensions) plus the Operator CMS add-on, which you can deploy at any level. The README is a "choose and
deploy your level" guide. Versions 7.1.0 and 7.2.0 were not published; their changes are included here.

### Added

- **Level 1, VOD Foundation** (`deploymentMode=foundation`, `.env` `DEPLOYMENT_MODE`): one `<stack>-transcode`
  state machine with no Lambda functions. It writes the same DynamoDB items, `<guid>/` layout and playback URLs as
  level 2, so moving between levels 1 and 2 is an in-place deploy that keeps assets. New `TranscodeStateMachineArn` output.
- At level 1, a level 2+ setting fails synth with `set DEPLOYMENT_MODE=full to enable <key>`.
- SSM parameters at every level: `/<stack>/WorkflowStateMachineArn`, `/<stack>/DeploymentMode` and `/<stack>/Capabilities`.
- Alarms on timed-out, throttled and aborted executions, and on the trigger dead-letter queue (after up to 2 hours of
  EventBridge retries), all notifying the SNS topic.
- A 30-day EventBridge archive of upload events; replaying an event only starts uploads that never ran.
- CloudFront caches errors briefly: 1 s for 403 and 500, 10 s for 400, 405, 414, 502, 503 and 504.
- `uploadSuffixAllowlist` (`UPLOAD_SUFFIX_ALLOWLIST`): start workflows only for video file suffixes. Always on at
  level 1, opt-in at level 2.
- Custom domain: `domainName` + `certificateArn` (`DOMAIN_NAME`, `CERTIFICATE_ARN`; set both, certificate in
  us-east-1), served with a TLS 1.2 minimum.
- Level-aware deploy tooling: `scripts/configure.sh` asks for the level first; `deployment/deploy.sh` adds
  `--mode full|foundation`, `--yes` and `--waf-web-acl-arn`, and refuses a level change while executions run, the
  trigger DLQ has messages, or (stepping down to level 1) level 2+ settings are on.
- Operator CMS: `GET /api/config` returns `deploymentMode`, `level` and `capabilities`; the console shows only the
  upload options and per-asset panels that apply, and adds Architecture and Workflow documentation pages.
- `source/modules/waf/deploy.sh` options `--waf-only`, `--arn-file` and `--yes`; `docs/architecture.md` with the diagrams.
- CI: a single `CI result` check to mark as required in branch protection; Dependabot also covers `source/modules`,
  runs weekly and groups minor and patch updates; harden-runner bumped.

### Changed

- "Overlays" are now called "feature flags". Context keys, `.env` keys and resources are unchanged.
- Thumbnails and poster are part of level 2 (on by default; `THUMBNAILS_PROFILE=OFF` opts out), not level 1.
- State-machine log groups are retained through a level change or stack delete (they still expire after one year).
- The UHD tier encodes H.265 (HEVC) instead of H.264; SD and HD stay H.264. Devices without HEVC decode cannot play
  UHD assets, and with `packagingProfile=ON` Apple devices should use the CMAF-HLS output rather than HLS/TS.
- Operator CMS works at every level: re-drive starts `/<stack>/WorkflowStateMachineArn`, so a level change needs no
  CMS redeploy, except after toggling `PACKAGING_PROFILE` (or `PER_FRAME_METRICS` while packaging is on).
- Operator CMS serves its API at `/api/*` on the CMS CloudFront distribution, so one WAF WebACL covers both.
  `ApiUrl` is now `https://<cms-domain>/api`; the `execute-api` URL is the new `DirectApiUrl` output. Rerun
  `source/cms/scripts/deploy-all.sh` to update.
- Operator CMS reads its settings from the repo-root `.env` (`-c` overrides); `deploy-all.sh` takes its environment
  from `CMS_ENVIRONMENT` and now defaults to `prod` (MFA required) instead of `dev`.
- The CMS per-frame metrics copy Lambda deploys only when packaging and per-frame metrics are both on.
- Core redeploys from the WAF module go through `deployment/deploy.sh`, so they get the build and the level checks.
- `scripts/configure.sh` shows saved or default values, uses arrow-key menus (`VOD_WIZARD_PLAIN=1` for numbered),
  validates input, adds `ENABLE_SNS`, `GEO_RESTRICTION`, `WAF_WEB_ACL_ARN` and `UPLOAD_CORS_ORIGINS` prompts, and
  drops the `ENABLE_SQS` prompt (set it in `.env`).

### Removed

- The v6 Solutions build pipeline (`deployment/build-s3-dist.sh`, `deployment/cdk-solution-helper/`,
  `deployment/run-unit-tests.sh`); build and test with `npm run build && npm test` at the repo root.
- Unused code and config, including the `MEDIACONVERT_ENDPOINT` substitution, CDK v1 feature flags in `cdk.json` and
  `source/modules/.env.example`.
- Operator CMS: `GET /api/config` no longer returns `cloudFrontDomain`, `sourceBucket` or `tableConfigured`, and v6
  item fallbacks are gone.

### Fixed

- Every S3 upload failed at Process because a child execution name exceeded 80 characters.
- CMS re-drive failed at Ingest with `ExecutionAlreadyExists`; a concurrent re-drive now gets a 409.
- Re-uploading a source to the same key reused the earlier upload's ad markers and captions.
- CMS: the page went blank on expanding *Per-frame quality metrics* in a tab opened before a CMS redeploy.
- CMS: an unreachable API (often CORS on `localhost`) now explains how to allow it; an empty stack shows *No assets yet*.
- CMS: extensions that add SSM discovery parameters no longer break the assets API.
- `scripts/configure.sh`: pressing Enter on a re-run no longer turns off optional stages or clears saved values;
  optional values can be cleared, and invalid choices and closed stdin are handled.

### Security

- aws-cdk-lib raised to 2.278.0 (the override in the root and `source/modules` `package.json` is now a caret range,
  so Dependabot can move it); react-router-dom raised to 7.18.7; `source/modules/package-lock.json` regenerated with integrity hashes.
- Service-role trust policies carry `aws:SourceAccount` / `aws:SourceArn` conditions (confused-deputy protection).
- CMS: the Cognito app client allows SRP only and OAuth is disabled; X-Ray tracing is on for the API stage; the assets
  Lambda no longer has `dynamodb:Scan` or `ssm:GetParameter`.
- README: a non-production sample-code notice and a Security section on public-by-default media delivery, pointing to
  [Secure Media Delivery at the Edge on AWS](https://docs.aws.amazon.com/solutions/secure-media-delivery-at-the-edge-on-aws/)
  for token-protected playback.
- CMS assets Lambda: quality-metric names must be plain identifiers before they are used in a regular expression,
  and extension routes run only for an extension's own function-valued keys.
- README: the per-frame metrics cost note no longer quotes an unsourced encode-time figure.

## [7.0.0] - 2026-11-09

Version 7.0.0 is a rewrite on native service integrations. There is no in-place upgrade from 6.x; deploy 7.0.0 as a
new stack.

### Added

- An Orchestrator Step Functions state machine (`{stack}-orchestrator`) runs Ingest, Process and Publish as child
  executions, one execution per asset, with no Lambda functions in the core stack. New `OrchestratorStateMachineArn` output.
- CMAF (HLS + DASH) output from one MediaConvert job with Automated ABR and QVBR; the `sd`, `hd` or `uhd` template is
  chosen per asset by probed video height. The source is probed with `mediaconvert:probe`.
- Idempotent ingestion: a deterministic 64-character hex `guid` (object key + S3 version ID), so a duplicate S3 event
  is not encoded twice; a new object version still reprocesses.
- Failures are recorded on the DynamoDB item (`workflowStatus=Error`, `errorStage`, `errorMessage`) with one
  notification. `workflowStatus` is `Ingest | Encoding | Complete | Error`; the item records `orchestratorExecutionArn`.
- CloudFront delivery with Origin Access Control, CORS and security headers, Range GET support, and optional
  `geoRestriction`, `priceClass` and `wafWebAclArn`.
- Source archiving to Glacier or Deep Archive (`archiveSource`) with object tagging and a lifecycle rule.
- Configuration through CDK context validated at synth (`email` required; `stackName`, `enableSns`, `enableSqs`,
  `archiveSource`, `priceClass`, `geoRestriction`, `wafWebAclArn`, `destinationRetentionDays`) or a repo-root `.env`
  (`VOD_ENV_FILE` selects another), with `deployment/deploy.sh`, `scripts/configure.sh` and `scripts/deploy-wizard.sh`.
- npm workspaces (`source/core`, `source/cms`, `source/contract`) and an extension seam in the core stack and CMS.
- SSM parameters under `/${stackName}/` (table, buckets, CloudFront domain, Orchestrator ARN) for companion stacks.
- Execution logging and X-Ray on every state machine, failure alarms, a CloudWatch dashboard and an EventBridge DLQ.
- Optional encoding features, configured by context key (called overlays until 7.3.0):
  - `packagingProfile=ON`: repackages a TS-HLS ladder (REMUX_ALL, no re-encode) into HLS/TS, CMAF-HLS and DASH.
  - `adMarkersProfile=ON`: SCTE-35 ad markers in HLS from a per-asset `<source>.esam.xml` ESAM sidecar (see `samples/ad-markers/`).
  - `captionsProfile=ON`: WebVTT (HLS, CMAF) and IMSC (DASH) from a per-asset `<source>.vtt` sidecar (see `samples/captions/`).
  - `perFrameMetrics=ON`: per-output VMAF, QVBR and SHOT_CHANGE CSV reports.
  - `thumbnailsProfile` (on by default): a poster and periodic thumbnails under `<guid>/thumbnails/`.
- Operator CMS (`source/cms`, optional `<stackName>-cms` stack): a Cognito-authenticated web app to browse and play
  assets (HLS, DASH, CMAF-HLS), view ABR ladders, quality metrics and ad breaks, pick posters, upload with sidecars and
  re-drive failed assets.

### Changed

- Stages no longer chain or notify on failure individually; failures go to the Orchestrator's single failure path.
- Publish success notifications (SNS, SQS) are best effort and no longer fail a `Complete` asset.
- Uploading a sidecar (`<source>.esam.xml`, `<source>.json`, `<source>.vtt`) does not start a workflow.
- Deploy with `cdk deploy`; CloudFormation parameters and the hosted launch template are removed.
- Requires Node.js 22 or later; Python is no longer required.

### Removed

- All solution workflow Lambda functions, the MediaInfo binary build step and the MP4 output.
- AWS Elemental MediaPackage VOD packaging, replaced by MediaConvert CMAF output.
- The stack-wide `tierOverride` context key. The quality tier is chosen per asset by probed video height.

## [6.1.18] - 2026-06-02

### Fixed

- Fixed typo in source-bucket lifecycle id suffix (#256)

### Security

- Security updates for npm packages

## [6.1.17] - 2026-03-31

### Security

- Security updates for npm packages

## [6.1.16] - 2026-03-10

### Changed

- Migration to guidance

## [6.1.15] - 2026-03-10

### Changed

- Migration to guidance

## [6.1.14] - 2025-09-23

### Security

- Security updates for npm packages

## [6.1.13] - 2025-08-26

### Changed

- Updated Lambda to Python 3.13

### Removed

- AppRegistry removed from solution

### Security

- Security updates for npm packages

## [6.1.12] - 2025-06-19

### Changed

- Updated Lambdas to NodeJS 22

### Security

- Security updates for npm packages

## [6.1.11] - 2025-03-14

### Security

- Security updates for npm packages

## [6.1.10] - 2024-11-21

### Security

- Security updates for npm packages

## [6.1.9] - 2024-09-17

### Security

- Security updates for npm packages

## [6.1.8] - 2024-08-22

### Security

- Security updates for npm packages

## [6.1.7] - 2024-08-09

### Security

- Security updates for transitive dependencies

## [6.1.6] - 2024-07-19

### Security

- Security updates for transitive dependencies

## [6.1.5] - 2023-10-30

### Security

- Security updates for transitive dependencies

## [6.1.4] - 2023-09-14

### Fixed

- Fixed typos ([PR #161](https://github.com/aws-solutions/video-on-demand-on-aws/pull/161), [PR #123](https://github.com/aws-solutions/video-on-demand-on-aws/pull/123), [PR #153](https://github.com/aws-solutions/video-on-demand-on-aws/issues/153))
- Fixed scripts to handle spaces in directory name ([Issue #141](https://github.com/aws-solutions/video-on-demand-on-aws/issues/153), [PR #142](https://github.com/aws-solutions/video-on-demand-on-aws/pull/142))

## [6.1.3] - 2023-07-10

### Changed

- Updated to JavaScript V3 SDK for NodeJS 18 update.
- All node JS Lambdas upgraded to NodeJS 18 runtime.
- Updated packages
- Removed deprecated moment package
- Enabled versioning and enforce SSL for S3 buckets
- Refactored S3 Config custom resource to reduce duplicated lines
- Updated S3 client configuration to use v4 signature by default and path addressing_style
- Updated operational metrics so that people can successfully opt out by following the Implementation Guide

## [6.1.2] - 2023-05-01

### Added

- Created unique cachePolicyName for CloudFront cache policy allowing the stack to deployed multiple times across regions.
- Added unique prefix for Application Registry name so if a stack update is performance the new application will show up in app manager.
- Added package-lock files to show snapshot of packages used during build.

### Removed

- Removed github action workflow files

## [6.1.1] - 2023-04-17

### Changed

- Updated object ownership configuration on the CloudFormation logging bucket

## [6.1.0] - 2023-02-27

### Changed

- Added region name and account ID to AppRegistry Application name
- Changed AppRegistry Attribute Group name to Region-StackName
- Updated AppRegistry attribute and tag names

### Fixed

- #155 appRegistry associateStack has been deprecated

## [6.0.0] - 2022-10-17

### Added

- Added cdk infrastructure in source/cdk directory
- Defined resources for cdk stack in source/cdk/lib/vod-stack.ts
- Added snapshot test to source/cdk/test directory
- Added SolutionId tag to resources
- Added cdk nag rule suppressions
- Added Service Catalog AppRegistry configuration

### Changed

- Removed CloudFormation template video-on-demand-on-aws.yaml
- Upgrade path from old versions require a delete and re-deploy since moving to CDK
- Use CachePolicy instead of ForwardedValues(deprecated) for cloudfront distribution
- Use @aws-solutions-constructs/aws-cloudfront-s3 construct for cloudfront distribution and destination bucket origin
- Updated deployment/build-s3-dist.sh to output cdk nag errors
- Updated to uuid v9

### Fixed

- Fixed mergeSettingsWithDefault arguments. Closes this issue <https://github.com/aws-solutions/video-on-demand-on-aws/issues/137>

## [5.3.1] - 2021-12-16

### Fixed

- Fixed spelling errors in CloudFormation template.

## [5.3.0] - 2021-11-17

### Added

- Added new input file types wmv, mkv, m3u8, mpeg, webm, and h264.
- Now allowing uppercase input file types to run the end to end video encoding workflow.
- Added the MXF and mxf file types. Closes this request <https://github.com/aws-solutions/video-on-demand-on-aws/issues/124>
- Additional headers added to Amazon CloudFront distribution attached to destination bucket for the out/* prefix. This will allow easier playback of content on modern browsers. Additional headers allowed are Origin, Access-Control-Allow-Origin, Access-Control-Request-Method, and Access-Control-Request-Headers.
- Additional methods added to Amazon CloudFront distribution for destination bucket. Head and options added.

### Changed

- Added steps in Readme to make building the project more clear.
- Added Readme build step to ensure bucket ownership when uploading build files.
- Removed deinterlacer preprocessor from templates to reduce costs. This causes MediaConvert jobs to run in Basic Tier mode instead of Pro Tier.
- Modified job templates that force output frame rate to 30, 24, or 15 fps to instead follow the source fps of your video file. This allows 60fps content, as well as PAL 25/50 fps video files to have their frame rate preserved.
- Removed Dash and MP4 outputs, leaving just the HLS output. This saves costs running this solution.
- Removed SelectorType and Tracks from job profiles, we will auto pick the first track. This allows audio only videos to encode without having an error.
- Changed AWS MediaConvert templates codecLevel to auto to allow for more supported input file types.
- Changed AWS MediaConvert audio track to auto to allow for video only workflows. This allows video files without audio track to work with the included AWS MediaConvert profiles.

### Fixed

- Fixed naming in the MediaConvert custom resource. Closes this PR <https://github.com/aws-solutions/video-on-demand-on-aws/pull/84>
- Update Axios package to 0.21.1

## [5.2.0] - 2020-12-10

### Added

- Support for S3 Signature Version4 for pre-signed URLs <https://github.com/awslabs/video-on-demand-on-aws/pull/111>
- New MediaConvert job templates with fewer HLS and DASH ABR renditions, updated encoder settings, and no presets
- Enabled point-in-time recovery backup for DynamoDB table

### Changed

- MediaInfo executable version (from v19.09 to v20.09) <https://github.com/awslabs/video-on-demand-on-aws/pull/116>
- CloudFront configuration improvements <https://github.com/awslabs/video-on-demand-on-aws/pull/96> <https://github.com/awslabs/video-on-demand-on-aws/pull/99>
- MediaConvert presets are no longer being created
- All new MediaConvert job templates gets created regardless of whether MediaPackage is enabled or not

### Fixed

- Settings are no longer overwritten when using custom templates <https://github.com/awslabs/video-on-demand-on-aws/pull/107>
- Solution now deploys even in regions with no MediaPackage support

## [5.1.0] - 2020-04-30

### Added

- Default encryption to SNS topic
- Environment variable to configure the AWS SDK to reuse TCP connections <https://docs.aws.amazon.com/sdk-for-javascript/v2/developer-guide/node-reusing-connections.html>
- SQS queue options at deployment to capture workflow outputs
- Support for accelerated transcoding in AWS Elemental MediaConvert: <https://aws.amazon.com/about-aws/whats-new/2019/10/announcing-new-aws-elemental-mediaconvert-features-for-accelerated-transcoding-dash-and-avc-video-quality/>
- support for Glacier deep archive

### Changed

- Lambda functions runtime to latest available (Node.js 12)
- Build assets to include package-lock.json files
- Build and test commands to use _npm ci_ instead of _npm install_
- Cloudformation template to use _AWS::Partition_ instead of _aws_
- Logic to add MediaPackage VOD as a custom origin to CloudFront (it's now done as a custom resource when the stack is created / updated)

### Fixed

- Links in README file
- fix to buildUrl function in output-validate lambda to support non root objects <https://github.com/awslabs/video-on-demand-on-aws/issues/61>
- fix mediainfo lambda function signing method error <https://github.com/awslabs/video-on-demand-on-aws/issues/670>

### Removed

- _'use strict'_ directives

## [5.0.0] - 2019-11-20

### Added

- MediaPackage VOD support
- Rotation support <https://github.com/awslabs/video-on-demand-on-aws/pull/27>

### Changed

- License to Apache-2.0
- Time properties in notification event (startTime and endTime) to use ISO 8601 formatting
- README to use correct casing for metadata sample
- Always use QVBR (Quality-Defined Variable Bitrate Control)
- DynamoDB table to use on-demand billing option
- Each function in the workflow to have its own role

### Fixed

- Typo in notification event property name (ecodeJobId -> encodeJobId)
- Links to issues in the CONTRIBUTING file
- Anonymized metrics helper to remove ServiceToken (which includes Lambda ARN) from sent data
- Suffix for supported format (mv4 -> m4v)
- Custom resource to handle WorkflowTrigger parameter update

### Removed

- References to unused workflowTrigger (Api)

## [4.3.0] - 2019-11-20

### Added

- CHANGELOG file

### Changed

- Lambda functions (except for mediainfo) runtime to nodejs10.x
- Mediainfo lambda function to python3.7
- Mediainfo executable version (from v0.7.92.1 to v19.09)
