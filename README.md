<!--
Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
SPDX-License-Identifier: Apache-2.0
-->

# Guidance for Video on Demand on AWS (v7.3.0)

Publish a video library to any device without building or running a transcoding pipeline. This Guidance
is for media, education and enterprise teams that need reliable, low-cost on-demand video.

A serverless, event-driven **video-on-demand (VOD)** workflow. Upload a source video to Amazon S3 and
the Guidance does the rest: AWS Step Functions orchestrates it, AWS Elemental MediaConvert probes and
transcodes it to adaptive-bitrate **CMAF (HLS and DASH)**, and Amazon CloudFront delivers it. Each
asset's status, outputs and playback URLs are recorded in Amazon DynamoDB, with optional notifications
through Amazon SNS and Amazon SQS.

Choose from four feature levels. Each level includes everything in the levels before it:

1. **VOD Foundation**: a single transcode workflow, from upload to playback.
2. **VOD on AWS** (default): the full ingest, process and publish workflow, with thumbnails and optional
   source archiving.
3. **Feature flags**: opt-in packaging, captions, ad markers and quality metrics.
4. **Extensions**: capabilities with their own lifecycle, such as a web application firewall (WAF) and
   server-side ad insertion.

The Operator CMS web console is an optional add-on for any level. To change level, change a setting and
redeploy in place. Published videos keep playing at the same URLs. See
[Choose your level](#choose-your-level).

Solution ID: **SO9674**. Orchestration uses Step Functions native service integrations, so the core stack
deploys **no AWS Lambda functions**.

> **Important:** This is sample code, for non-production usage. You should work with your security and
> legal teams to meet your organizational security, regulatory and compliance requirements before
> deployment.

## Benefits

### Automated from upload to playback

AWS Step Functions orchestrates ingest, transcoding and publishing through native integrations with AWS
Elemental MediaConvert, Amazon S3 and Amazon DynamoDB, with no servers to manage. Built-in retries,
failure tracking and alarms keep every asset's status visible.

### Optimize storage and delivery costs

Quality-Defined Variable Bitrate (QVBR) and Automated ABR encoding produce smaller files at lower bitrates
for comparable quality, so you pay less to store and deliver every title. Encode once and repackage to
HLS, CMAF and DASH with a packaging-only MediaConvert job that remuxes without re-encoding. Tune the
encoding settings to your quality and cost targets, and archive source files to S3 Glacier.

### Deliver to every device, and grow as you need

Transcode once to adaptive-bitrate CMAF (HLS and DASH) and deliver worldwide through Amazon CloudFront
with origin access control. Start simple and turn on packaging, captions, ad markers or an operator
console when you need them. Published videos keep their URLs.

## On this page

- [Benefits](#benefits)
- [Architecture](#architecture)
- [Choose your level](#choose-your-level)
- [Repository layout](#repository-layout)
- [Prerequisites](#prerequisites)
- [Deploy](#deploy)
- [Configuration](#configuration)
- [MediaConvert job templates](#mediaconvert-job-templates)
- [Quickstart: your first transcode](#quickstart-your-first-transcode)
- [Cost](#cost)
- [Quotas and limits](#quotas-and-limits)
- [Next steps](#next-steps)
- [Uninstall](#uninstall)
- [Known limitations](#known-limitations)
- [Security](#security)
- [Revisions](#revisions)
- [Contributing and license](#contributing-and-license)
- [Notices](#notices)

## Architecture

Each diagram carries its numbered steps. The same steps as text, with notes for each level, are in
[docs/architecture.md](docs/architecture.md).

### Level 1: VOD Foundation

![Video on Demand on AWS, level 1 VOD Foundation: an S3 upload triggers one Step Functions transcode state machine that probes the source, runs one MediaConvert CMAF job, records the asset in DynamoDB and notifies SNS; CloudFront delivers the output through OAC.](assets/architecture-foundation.png)

### Level 2: VOD on AWS (with level 3 feature flags)

![Video on Demand on AWS (SO9674) level 2 architecture: an S3 upload event starts the Step Functions Orchestrator, which runs Ingest, Process and Publish; MediaConvert runs ABR encoding and, with the packaging feature flag, a packaging job, writing to the destination S3 bucket that CloudFront delivers to players. Sources can archive to S3 Glacier; DynamoDB, SNS and CloudWatch hold state, notifications and alarms. Level 4 AWS WAF and AWS Elemental MediaTailor are shown alongside.](assets/architecture-vod.png)

### Operator CMS add-on

![Video on Demand on AWS, Operator CMS add-on: a CloudFront distribution serves the React web app from S3 and a Cognito-authorized API Gateway REST API at /api, whose Lambda reads the core stack's DynamoDB table and SSM parameters and re-drives failed assets through the core workflow (transcode or Orchestrator); browsers upload to the source bucket with Cognito identity pool credentials.](assets/architecture-cms.png)

Level 4 companion modules are separate stacks too: the WAF allow-list is a us-east-1 WebACL attached to the
core stack's distribution. See [the Operator CMS README](source/cms/README.md) and
[the WAF README](source/modules/waf/README.md).

## Choose your level

Video on Demand on AWS has four feature levels. Each level includes everything below it. Levels 1 to 3
are one core stack that you update in place; level 4 adds extensions and companion modules. The
**Operator CMS** is not a level: it is an add-on you can turn on at any level, with any feature flags or
extensions, and it adapts to what the core stack provides.

| Level | What you get | Turn it on with | Stack |
|---|---|---|---|
| **1. VOD Foundation** | Upload to playback with the fewest moving parts: one transcode workflow, CMAF HLS + DASH (SD/HD/UHD), CloudFront, SNS email, alarms | `DEPLOYMENT_MODE=foundation` | core stack |
| **2. VOD on AWS** (default) | Orchestrated, staged processing: Orchestrator + Ingest, Process and Publish, metadata validation, thumbnails and poster, source archive, SQS results | `DEPLOYMENT_MODE=full` | core stack, in-place update |
| **3. Feature flags** | Opt-in encoding: packaging (HLS/TS + CMAF-HLS + DASH), captions, SCTE-35 ad markers, per-frame quality metrics | One `*_PROFILE=ON` setting each | core stack, in-place update |
| **4. Extensions** | Capabilities with their own lifecycle: the streaming-media WAF allow-list, MediaTailor SSAI, installed extensions | `WAF_ALLOWED_*`, `VOD_EXTENSIONS` | companion modules or extensions |
| **Operator CMS add-on** (any level) | A web console: Cognito sign-in (MFA required in `prod`), upload, catalog, players, re-drive, plus posters, thumbnails, quality metrics and ad breaks when the core stack provides them | `DEPLOY_CMS=true` | companion stack `<stack>-cms` |

### Feature by level

● included · ○ available, turn on with a setting · – not available.

| Feature | 1. VOD Foundation | 2. VOD on AWS | 3. Feature flags | 4. Extensions |
|---|:-:|:-:|:-:|:-:|
| S3 upload starts the workflow through EventBridge; duplicate uploads skipped | ● | ● | ● | ● |
| Probe-based tier (SD, HD, UHD); CMAF HLS + DASH; same `<guid>/` output layout | ● | ● | ● | ● |
| Versioned, encrypted, private buckets; DynamoDB job table (one item shape) | ● | ● | ● | ● |
| CloudFront with OAC and HTTP/3; short cache times for error responses | ● | ● | ● | ● |
| Price class, geo restriction, custom domain (TLS 1.2), output retention | ○ | ○ | ○ | ○ |
| SNS email; alarms for failed, timed-out, throttled, aborted executions and failed triggers | ● | ● | ● | ● |
| 30-day replay archive of upload events (replays start uploads that never ran); X-Ray and execution logs (retained) | ● | ● | ● | ● |
| Only video file types start a workflow | ● | ○ `UPLOAD_SUFFIX_ALLOWLIST` | ○ | ○ |
| Orchestrator + Ingest, Process, Publish; metadata validation, per-asset config | – | ● | ● | ● |
| Thumbnails and poster image | – | ● on by default (`THUMBNAILS_PROFILE=OFF` opts out) | ● | ● |
| Archive sources to S3 Glacier or Deep Archive; SQS result queue | – | ○ | ○ | ○ |
| Packaging: HLS/TS, CMAF-HLS and DASH | – | – | ○ `PACKAGING_PROFILE` | ○ |
| Captions from a WebVTT sidecar | – | – | ○ `CAPTIONS_PROFILE` | ○ |
| SCTE-35 ad markers from an ESAM sidecar | – | – | ○ `AD_MARKERS_PROFILE` | ○ |
| Per-frame quality metrics (VMAF, QVBR) | – | – | ○ `PER_FRAME_METRICS` | ○ |
| **Operator CMS add-on** (sign-in, upload, catalog, players, re-drive) | ○ `DEPLOY_CMS` | ○ | ○ | ○ |
| Streaming-media WAF allow-list (companion module) | ○ | ○ | ○ | ○ |
| MediaTailor server-side ad insertion (optional integration, not in this repository; needs packaging + ad markers) | – | – | – | ○ |
| Installed extensions (`VOD_EXTENSIONS`; none ship in this repository) | – | – | – | ○ |

**Guard rails.** One capability table ([`source/contract/src/levels.ts`](source/contract/src/levels.ts))
decides which level each setting needs. A setting above your level fails `cdk synth` and names the fix, for
example `set DEPLOYMENT_MODE=full to enable captionsProfile`.

**Stepping between levels.** Change one setting and redeploy (`deployment/deploy.sh` or
`scripts/deploy-wizard.sh`). Buckets, the job table, the CloudFront domain, asset IDs and playback URLs are
kept; only the workflow state machines change. The deploy scripts refuse a level change while executions are
running or the trigger dead-letter queue has messages. Stepping down to level 1 is allowed only when no level 2+
setting is on. A deployed Operator CMS keeps working across level changes without a redeploy: it reads the
core stack's level and capabilities at run time (within a minute) and lists assets from every level, because
every level writes the same item shape. The one exception: redeploy the CMS after turning `PACKAGING_PROFILE`
on or off, or `PER_FRAME_METRICS` while packaging is on.

## Repository layout

npm workspaces with a single root `package-lock.json`:

```
source/
  contract/          @vod/contract: feature levels + capability table, SSM discovery keys, item contract
  core/              @vod/core: the core VideoOnDemand stack (levels 1 to 3)
  cms/
    backend/         Operator CMS add-on stack (Cognito, API, hosting)
    frontend/        Operator CMS add-on web app (React, Vite, Cloudscape)
  modules/
    waf/             level 4 companion module: CloudFront WAF allow-list (us-east-1; own workspaces root)
deployment/          deploy.sh, lib/levels.sh (level preflight)
scripts/             configure.sh + deploy-wizard.sh (guided setup), synth-matrix.sh (template diffs)
assets/              architecture diagrams (level 1, level 2 with feature flags, Operator CMS add-on)
samples/             sidecar examples (ESAM, WebVTT)
docs/                architecture.md (diagram steps as text)
.env.example         the one deploy-config template for every stack
```

## Prerequisites

- **Operating system:** macOS or Linux (the scripts are Bash). On Windows, use
  [WSL](https://learn.microsoft.com/windows/wsl/).
- **AWS account permissions** to create Amazon S3, Amazon CloudFront, AWS Step Functions, AWS Elemental
  MediaConvert, Amazon DynamoDB, Amazon SNS, Amazon SQS, Amazon EventBridge, Amazon CloudWatch (logs,
  alarms, dashboards), AWS X-Ray, AWS Systems Manager Parameter Store and IAM resources, and to assume the
  CDK bootstrap roles (`cdk-hnb659fds-*`). The Operator CMS also creates Amazon Cognito, Amazon API Gateway and
  AWS Lambda resources; the WAF allow-list creates AWS WAF resources in us-east-1.
- **Node.js 22+** (`.nvmrc`), and network access for the first `npm ci`.
- **AWS CLI v2**, configured for the target account and Region.
- For the guided scripts: Bash, plus [FFmpeg](https://ffmpeg.org/) and `python3` (preinstalled on macOS
  and most Linux) for the optional smoke test.
- **Supported Regions:** any Region where AWS Elemental MediaConvert is available (see the
  [MediaConvert endpoints](https://docs.aws.amazon.com/general/latest/gr/mediaconvert.html)). The
  Guidance is single-Region (CloudFront is global). **us-east-1**, **us-west-2** and **eu-west-1** have the
  higher default on-demand queue concurrency (200 vs 100).
- CDK bootstrapped once per account/Region: `npx cdk bootstrap aws://<ACCOUNT_ID>/<REGION>`, plus
  us-east-1 if you use the WAF allow-list (the deploy wizard checks both and offers to do it).

## Deploy

All inputs are **CDK context**, validated at synth time, and live in one repo-root `.env` (template:
[`.env.example`](.env.example)) that every stack and script reads; `-c key=value` overrides it. Full
reference: [Configuration](#configuration).

```bash
git clone -b release/v7.3.0 https://github.com/aws-solutions-library-samples/video-on-demand-on-aws.git
cd video-on-demand-on-aws
```

Every level can be deployed two ways:

- **Guided:** `scripts/configure.sh` asks for your level first, then only the settings that apply, writes
  `.env`, and hands off to `scripts/deploy-wizard.sh`, which deploys each stack in order and can run a smoke
  test. Re-run `configure.sh` to change settings (Enter keeps each saved value), or `deploy-wizard.sh` to
  redeploy as is.
- **Scripted:** edit `.env` (`cp .env.example .env`, set `EMAIL`), then run the commands shown for each level.
  `deployment/deploy.sh --dry-run` prints the command without deploying; `--email`, `--stack`, `--region`
  and `--mode full|foundation` override `.env`; `--yes` skips the level-change confirmation (for CI).

The wizard shows your deployed level and the next one ("You are on level 1 (VOD Foundation). Next: ...").

### Level 1: VOD Foundation

Guided: run `scripts/configure.sh` and choose **foundation** as the level. Scripted:

```bash
cp .env.example .env              # set EMAIL; set DEPLOYMENT_MODE=foundation
deployment/deploy.sh --mode foundation
# manual equivalent:
npm ci && npm run build -w @vod/contract -w @vod/core && cd source/core && npm run cdk -- deploy VideoOnDemand -c email=you@example.com -c deploymentMode=foundation
```

| Options at level 1 | `.env` key |
|---|---|
| Stack name, notifications | `STACK_NAME`, `ENABLE_SNS` |
| Delivery: price class, geo restriction, existing WebACL, custom domain | `PRICE_CLASS`, `GEO_RESTRICTION`, `WAF_WEB_ACL_ARN`, `DOMAIN_NAME` + `CERTIFICATE_ARN` |
| Output retention, browser-upload CORS | `DESTINATION_RETENTION_DAYS`, `UPLOAD_CORS_ORIGINS` |
| WAF allow-list companion module (level 4, works at any level) | `WAF_ALLOWED_COUNTRIES`, `WAF_ALLOWED_IPS` |
| Operator CMS add-on | `DEPLOY_CMS=true` (see [Operator CMS add-on](#operator-cms-add-on-any-level)) |

Outputs: `SourceBucket`, `DestinationBucket`, `CloudFrontDomainName`, `DynamoDBTable`,
`TranscodeStateMachineArn`. Validate (replace `VideoOnDemand` if you set `STACK_NAME`):

```bash
aws cloudformation describe-stacks --stack-name VideoOnDemand --query "Stacks[0].StackStatus" --output text
aws ssm get-parameters-by-path --path /VideoOnDemand/ --query "Parameters[].Name" --output table
aws stepfunctions list-state-machines --query "stateMachines[?starts_with(name, 'VideoOnDemand')].name" --output table   # 1: VideoOnDemand-transcode
```

Confirm the **AWS Notification - Subscription Confirmation** email, then run the
[Quickstart](#quickstart-your-first-transcode). Level 1 is the right choice when you only need upload to
playback; step up when you want staged processing, thumbnails, feature flags or the Operator CMS.

### Level 2: VOD on AWS

The default. Guided: `scripts/configure.sh` and choose **full**. Scripted:

```bash
cp .env.example .env              # set EMAIL; DEPLOYMENT_MODE=full is the default
deployment/deploy.sh
# manual equivalent:
npm ci && npm run build -w @vod/contract -w @vod/core && cd source/core && npm run cdk -- deploy VideoOnDemand -c email=you@example.com
```

**Step up from level 1:** set `DEPLOYMENT_MODE=full` in `.env` and run `deployment/deploy.sh` (or
`deploy.sh --mode full`). The script checks that no executions are running and the trigger DLQ is empty,
shows what is kept and asks you to confirm.

| Options added at level 2 | `.env` key | Default |
|---|---|---|
| Thumbnails and poster | `THUMBNAILS_PROFILE` | `ON` |
| Archive sources after publish | `ARCHIVE_SOURCE` (`NONE` \| `GLACIER` \| `DEEP_ARCHIVE`) | `NONE` |
| SQS result queue | `ENABLE_SQS` | `false` |
| Start workflows only for video file types | `UPLOAD_SUFFIX_ALLOWLIST` | `OFF` |

Outputs: the level 1 outputs without `TranscodeStateMachineArn`, plus `OrchestratorStateMachineArn`,
`IngestStateMachineArn`, `ProcessStateMachineArn` and `PublishStateMachineArn`. `list-state-machines` shows
four: `VideoOnDemand-orchestrator`, `-ingest`, `-process` and `-publish`.

### Level 3: Feature flags

Needs level 2. Guided: the **Feature flags** stage of `scripts/configure.sh`. Scripted: set one or more keys
in `.env` and redeploy the core stack in place:

```bash
# .env
CAPTIONS_PROFILE=ON
deployment/deploy.sh
```

| Feature flag | `.env` key | More |
|---|---|---|
| Multi-format packaging (HLS/TS + CMAF-HLS + DASH from one REMUX_ALL job). **REMUX_ALL requires your account to be allow-listed: request it through AWS Support first.** | `PACKAGING_PROFILE=ON` | [config](#configuration) |
| SCTE-35 ad markers from a `<source-key>.esam.xml` sidecar (for `movie.mp4`: `movie.mp4.esam.xml`) | `AD_MARKERS_PROFILE=ON` | [sample](samples/ad-markers/README.md) |
| WebVTT / IMSC captions from a `<source-key>.vtt` sidecar (for `movie.mp4`: `movie.mp4.vtt`) | `CAPTIONS_PROFILE=ON` | [sample](samples/captions/README.md) |
| Per-frame quality metrics (VMAF, QVBR, SHOT_CHANGE) | `PER_FRAME_METRICS=ON` | [config](#configuration) |

Feature flags compose (captions and ad markers both apply with packaging on), add no Lambda functions, and
leave the template byte-identical when off. A sidecar is named after the full source key plus its suffix and
sits next to the video; upload it first. A sidecar with any other name (for example `movie.vtt`) is ignored
and the asset encodes without it. To validate, upload a sidecar and then its video, and check the manifests
(a subtitles track for captions) or the asset's quality metrics.

### Level 4: Extensions

Companion modules and extensions, each with its own lifecycle:

| Extension | Status | Turn it on with |
|---|---|---|
| Streaming-media WAF allow-list (us-east-1 WebACL; blocks by default, allows listed countries and/or IPv4 ranges) | Ships in `source/modules/waf`; works at any level | `WAF_ALLOWED_COUNTRIES` and/or `WAF_ALLOWED_IPS`, then `scripts/deploy-wizard.sh` or `source/modules/waf/deploy.sh --region <core-region>` |
| Your own WebACL | Any level | `WAF_WEB_ACL_ARN=<arn>` on the core stack |
| MediaTailor server-side ad insertion | Optional integration, not in this repository; needs packaging + ad markers (HLS only) | Your own MediaTailor configuration; publish its HLS endpoint prefix as `/<stackName>/SsaiHlsManifestEndpointPrefix` to show the Operator CMS SSAI player |
| Installed extensions through the extension seam | None ship in this repository | `VOD_EXTENSIONS=<id>,...` (needs `DEPLOYMENT_MODE=full`) |

The WAF allow-list is its own CloudFormation stack, `<stackName>-waf`, in us-east-1 (a CloudFront WebACL must
live there). `source/modules/waf/deploy.sh` deploys it, then redeploys the core stack with its WebACL ARN
(`wafWebAclArn`) through `deployment/deploy.sh`, so the level preflight runs (`--yes` for CI; `--waf-only` stops
after the WAF stack). The core stack holds only that ARN. The deploy wizard saves the ARN as `WAF_WEB_ACL_ARN`, so
later core deploys keep it attached; `deploy.sh` prints the line to add to `.env` instead. To check it, open the
WebACL's **Sampled requests** in the AWS WAF console (us-east-1): allowed countries show `ALLOW`, others `BLOCK`. See [the WAF README](source/modules/waf/README.md).

### Operator CMS add-on (any level)

Works at every level, with any feature flags or extensions. Guided: answer **yes** to the Operator CMS question in
`scripts/configure.sh` (`DEPLOY_CMS=true`), then `scripts/deploy-wizard.sh`. Scripted:

```bash
deployment/deploy.sh                                  # core stack first (any level)
source/cms/scripts/deploy-all.sh vod-cms prod         # Operator CMS stack <stack>-cms + web app
```

| Option | `.env` key | Default |
|---|---|---|
| Environment: `prod` retains the user pool; `dev` deletes everything with the stack (`deploy-all.sh`'s second argument overrides it) | `CMS_ENVIRONMENT` | `prod` |
| Sign-in MFA | `CMS_MFA` (`REQUIRED` \| `OPTIONAL` \| `OFF`) | `REQUIRED` in prod, `OFF` in dev |
| First operator username (Cognito emails a temporary password) | `CMS_ADMIN_USER` | `admin` |
| Let the Vite dev server call a prod API | `CMS_ALLOW_LOCALHOST` | `false` |

The wizard creates the first operator user and adds the CMS origin to `UPLOAD_CORS_ORIGINS`, then redeploys
the core stack so browser uploads work. With packaging and per-frame metrics both on, `deploy-all.sh` also deploys the Lambda
that copies the metrics reports out of the intermediate bucket. Validate: sign in at `https://<DistributionDomainName>` (stack output), upload a clip and
watch it reach **Complete**. Assets made before the CMS existed are listed too. The console shows the core stack's level and adapts to it:
the caption / ESAM upload fields appear only when those feature flags are on, and each asset shows the outputs it
has (a level 1 asset has no poster or scrub thumbnails; assets made at a higher level keep theirs after a step down). Re-drive starts the
core stack's workflow at any level. Redeploy the CMS after turning `PACKAGING_PROFILE` on or off, or `PER_FRAME_METRICS` while packaging is
on. Full
reference: [the Operator CMS README](source/cms/README.md).

### Stepping down, and coming from Foundation v2

- **Level 2 to level 1:** turn off every level 2+ setting
  (`THUMBNAILS_PROFILE=OFF`, `ENABLE_SQS=false`, `ARCHIVE_SOURCE=NONE`, `UPLOAD_SUFFIX_ALLOWLIST` unset or `ON`,
  feature flags, `VOD_EXTENSIONS`),
  set `DEPLOYMENT_MODE=foundation` and run `deployment/deploy.sh`. `configure.sh` writes these defaults for
  you when you choose level 1. Existing assets keep playing. The WAF allow-list and the Operator CMS can stay;
  redeploy the CMS if `PACKAGING_PROFILE` was on.
- **From the separate Guidance for VOD on AWS Foundation (v2):** deploy a new stack from this repository at
  level 1 with a different `STACK_NAME`, and send new uploads to it. There is no in-place upgrade or data
  migration. Keep the v2 stack until no player uses its CloudFront domain, and export its job table first if
  you need the history.

### Outputs and discovery

Every level publishes `/<stackName>/SourceBucket`, `DestinationBucket`, `CloudFrontDomainName`,
`DynamoDBTable`, `WorkflowStateMachineArn` (the entry state machine: `-transcode` on level 1,
`-orchestrator` on level 2+), `DeploymentMode` (`foundation` | `full`) and `Capabilities` (JSON: the level and
which feature flags and extensions are on) as SSM parameters. Level 2+ also publishes
`OrchestratorStateMachineArn`, and `PACKAGING_PROFILE=ON` adds `IntermediateBucket`. The keys are defined once
in [`source/contract/src/ssm.ts`](source/contract/src/ssm.ts). The Operator CMS, companion modules and the
Quickstart read them.

## Configuration

Every input is **CDK context**, validated at synth time in `source/core/lib/context.ts`, so a bad value
fails `cdk synth` / `cdk deploy` with an actionable message. There are no CloudFormation parameters.
Values come from an explicit `-c key=value` (or `cdk.json` context), else the matching `UPPER_SNAKE_CASE`
variable (`packagingProfile` → `PACKAGING_PROFILE`) in the repo-root `.env`. Set `VOD_ENV_FILE=<path>` to
use another file (for example `.env.prod`), or `VOD_ENV_FILE=none` to ignore `.env`. The Operator CMS context
keys are in [its README](source/cms/README.md).

| Context key | Level | Default | Purpose |
|---|:-:|---|---|
| `deploymentMode` | 1 | `full` | The feature level of the core stack: `foundation` (level 1, VOD Foundation: one transcode state machine) \| `full` (level 2, VOD on AWS). Settings above level 1 fail synth in `foundation` and name the fix. |
| `email` | 1 | **required** | Address subscribed to the SNS notifications topic (ingest / publish / error). |
| `stackName` | 1 | `VideoOnDemand` | CloudFormation stack name; also the prefix of the `/<stackName>/…` SSM parameters and the archive-lifecycle tag key. |
| `enableSns` | 1 | `true` | Send workflow success/failure notifications to SNS. |
| `enableSqs` | 2 | `false` | Also deliver the workflow result payload to an SQS queue. |
| `archiveSource` | 2 | `NONE` | Source-archive class, applied by tag + lifecycle rule: `NONE` \| `GLACIER` \| `DEEP_ARCHIVE`. |
| `uploadSuffixAllowlist` | 2 | `OFF` (level 2+), always on at level 1 | `ON` starts a workflow only for common video file suffixes (`.mp4`, `.mov`, `.mxf`, `.mkv`, ... in either case). `OFF` keeps the exclusion list: every upload except sidecars starts a run. |
| `priceClass` | 1 | `PriceClass_All` | CloudFront price class: `PriceClass_100` \| `PriceClass_200` \| `PriceClass_All`. |
| `geoRestriction` | 1 | (none) | CloudFront geo-restriction allow-list (ISO 3166-1 alpha-2 codes). |
| `wafWebAclArn` | 1 | (none) | AWS WAFv2 (CLOUDFRONT scope) web ACL ARN to associate with the distribution. |
| `domainName` | 1 | (none) | Custom domain for the distribution (for example `video.example.com`). Set with `certificateArn`; the distribution then enforces a `TLSv1.2_2021` minimum. Point a DNS CNAME (or Route 53 alias) at the CloudFront domain after deploy. |
| `certificateArn` | 1 | (none) | ACM certificate ARN in **us-east-1** covering `domainName`. Required with it. |
| `destinationRetentionDays` | 1 | (none) | Lifecycle expiry (days) on the output bucket; unset = keep indefinitely. |
| `uploadCorsOrigins` | 1 | (none) | CORS allow-list on the source bucket for browser uploads (comma-separated). `*` is a fine starting point; uploads still need a signed-in operator's Cognito credentials. Narrow it to the Operator CMS CloudFront origin for production (the deploy wizard does this for you). |
| `vodExtensions` | 4 | (none) | Installed extensions to enable, comma-separated (`VOD_EXTENSIONS`); read by the core stack and the Operator CMS. None ship in this repository. |
| `packagingProfile` | 3 | `OFF` | Two-job REMUX_ALL packaging: each tier (SD/HD/UHD by probed height) encodes a TS-HLS ladder, then one passthrough job repackages every rendition into HLS/TS, CMAF-HLS and DASH, with no re-encode. Requires the account to be allow-listed for REMUX_ALL (request through AWS Support). |
| `adMarkersProfile` | 3 | `OFF` | SCTE-35 ad-break markers from a per-asset `<source-key>.esam.xml` ESAM sidecar (for example `movie.mp4.esam.xml`); a source without one encodes normally. See [`samples/ad-markers`](samples/ad-markers/README.md). |
| `captionsProfile` | 3 | `OFF` | WebVTT (HLS/CMAF) + IMSC (DASH) captions from a per-asset `<source-key>.vtt` sidecar (for example `movie.mp4.vtt`); a source without one encodes normally. See [`samples/captions`](samples/captions/README.md). |
| `perFrameMetrics` | 3 | `OFF` | Per-output VMAF / QVBR / SHOT_CHANGE CSV reports from MediaConvert. Adds encode time and cost, most with VMAF on 4K sources. |
| `thumbnailsProfile` | 2 | `ON` (level 2+), `OFF` (level 1) | FRAME_CAPTURE poster + periodic thumbnails to `<guid>/thumbnails/`, with `posterUrl` on the item. Set `OFF` to opt out. Not available at level 1. |

**Level** is the lowest level that accepts a non-default value. Every feature flag is native (no Lambda) and leaves the default template byte-identical when off. Feature
flags compose: for example captions and ad markers both apply with packaging on.

The **WAF allow-list** companion module reads its own keys from the same `.env` (full reference in
[its README](source/modules/waf/README.md)):

| `.env` key | Default | Purpose |
|---|---|---|
| `WAF_ALLOWED_COUNTRIES` | (none) | Viewer countries the WebACL allows (ISO 3166-1 alpha-2). Separate from the core stack's `geoRestriction`. |
| `WAF_ALLOWED_IPS` | (none) | Source IPv4 CIDRs the WebACL allows, whatever the country. A request is allowed if either list matches; set at least one. |

## MediaConvert job templates

Encoding settings live as JSON in [`source/core/lib/job-templates/`](source/core/lib/job-templates/). They
are read at synth time and become the `Settings` of the MediaConvert `CreateJob` call in the Process state
machine (they are not deployed as MediaConvert job template resources). The Process stage picks a tier from
the probed source height:

| Tier | Source height | Template | Video codec | Automated ABR ladder |
|---|---|---|---|---|
| SD | below 720 | `sd.json` | H.264 High | up to 4 renditions, 400 kbps to 2.5 Mbps, up to 960x540 |
| HD | 720 to 1439 | `hd.json` | H.264 High | up to 6 renditions, 600 kbps to 6 Mbps, up to 1920x1080 |
| UHD | 1440 and above | `uhd.json` | HEVC (H.265) Main | up to 8 renditions, 800 kbps to 16 Mbps, up to 3840x2160 |

Every tier uses Automated ABR (MediaConvert chooses the rendition count, resolutions and bitrates within
these limits), QVBR rate control with multi-pass HQ, AAC-LC 128 kbps stereo audio, and one CMAF output
group (HLS + DASH, 6 s segments, 2 s fragments).

**UHD is a full HEVC ladder:** every UHD rendition, including the lowest, is HEVC, so a UHD asset plays only
on devices and players that decode HEVC (for example Safari and Apple devices, most smart TVs and
streaming devices; browser support elsewhere depends on the OS and hardware). HEVC is also billed at a
higher MediaConvert rate than H.264. If you need UHD assets to play everywhere, add H.264 renditions to
`uhd.json` or route UHD sources to the HD tier.

With `packagingProfile=ON` the `sd-ladder.json`, `hd-ladder.json` and `uhd-ladder.json` templates are
used instead (the same ladders written as TS-HLS), and `package-drm.json` repackages them with no
re-encode. Keep each tier and its `-ladder` twin in step when you change one.

> **UHD with packaging on:** validate UHD playback on your target devices before enabling packaging for UHD.

**These templates are a starting point.** They target general-purpose web and device playback, not a
specific catalog or audience. Codec, ladder shape, bitrate ceilings, quality level, GOP and segment
lengths, audio layout and captions are all business decisions that depend on your content, your viewers'
devices and networks, and your cost targets. Tune them before production: edit the JSON, run the unit tests
(`npm test -w @vod/core`), redeploy, and compare output on your own content (`perFrameMetrics=ON` adds
VMAF reports to help). Your AWS account team and AWS Elemental Media Services specialists can help you
tailor the encoding parameters to your business requirements.

## Quickstart: your first transcode

Works at every level. `scripts/deploy-wizard.sh` can run this for you as its last stage. To do it by hand,
after the core stack is deployed (needs [FFmpeg](https://ffmpeg.org/) and the AWS CLI pointed
at the deployment Region):

```bash
STACK=VideoOnDemand   # or your STACK_NAME
param() { aws ssm get-parameter --name "/$STACK/$1" --query Parameter.Value --output text; }
SRC_BUCKET=$(param SourceBucket); WORKFLOW_SM=$(param WorkflowStateMachineArn); TABLE=$(param DynamoDBTable)

# 1. Make a 30 s synthetic colour-bar clip (no licensing questions)
ffmpeg -f lavfi -i "smptehdbars=size=1920x1080:rate=25:duration=30" \
  -f lavfi -i "sine=frequency=1000:sample_rate=48000:duration=30" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest sample.mp4

# 2. Upload it to the source bucket. Level 2+: any object except a sidecar (*.esam.xml, *.json, and *.vtt with
#    captions on) starts a run; level 1 (and UPLOAD_SUFFIX_ALLOWLIST=ON): only video file types
aws s3 cp sample.mp4 "s3://$SRC_BUCKET/sample.mp4"

# 3. Watch the workflow (-transcode on level 1, -orchestrator on level 2+; a 30 s clip takes a few minutes)
aws stepfunctions list-executions --state-machine-arn "$WORKFLOW_SM" --max-results 5 \
  --query "executions[].{name:name,status:status}" --output table

# 4. When workflowStatus is Complete, read the playback URLs
aws dynamodb scan --table-name "$TABLE" --filter-expression "srcVideo = :k" \
  --expression-attribute-values '{":k":{"S":"sample.mp4"}}' \
  --query "Items[].{status:workflowStatus.S,hls:hlsUrl.S,dash:dashUrl.S}" --output table
```

Playback URLs are `https://<CloudFrontDomainName>/<guid>/index.m3u8` (HLS) and `…/index.mpd` (DASH);
with `packagingProfile=ON` they are `…/<guid>/hls/index.m3u8` and `…/<guid>/dash/index.mpd`. Open them
in the [hls.js](https://hlsjs.video-dev.org/demo/) or [dash.js](https://reference.dashif.org/dash.js/)
demo players, Safari or VLC. The SNS topic also emails you the URLs once you confirm the subscription
email sent at deploy.

## Cost

You are responsible for the cost of the AWS services used. Everything is on-demand and pay-per-use, so
an idle stack costs little beyond stored bytes. The main drivers:

- **AWS Elemental MediaConvert**: billed per output minute; the rate depends on resolution and features.
  Usually the largest line item.
- **Amazon S3**: storage for source and outputs, plus requests. Output storage grows without bound
  unless you set `destinationRetentionDays`.
- **Amazon CloudFront**: data transfer out and requests; scales with playback.
- **DynamoDB, Step Functions (Standard), SNS, SQS, EventBridge**: small per-workflow charges.
- The Operator CMS adds Cognito, API Gateway and Lambda charges; companion modules add their own (for example
  WAF per WebACL and request, MediaTailor per ad-insertion session).

**Cost by level.** For the same videos, MediaConvert and CloudFront cost the same at every level. Level 2 adds
more Step Functions state transitions per asset and, with thumbnails on, a FRAME_CAPTURE output; level 3 adds
the per-use cost of the feature flags you turn on (longer encodes with VMAF metrics, especially on 4K, a second
packaging job); level 4 adds each module's own charges; the Operator CMS add-on adds Cognito, API Gateway
and Lambda at any level. VOD
Foundation means the fewest moving parts, not a lower bill.

We recommend creating a [budget](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-create.html)
through [AWS Cost Explorer](https://aws.amazon.com/aws-cost-management/aws-cost-explorer/) to help manage
costs. Prices are subject to change; see each service's pricing page for full details.

### Sample cost table

The following table is a sample monthly cost breakdown for deploying the core stack at level 2 with the default
settings in the US East (N. Virginia) Region (`us-east-1`), as of November 2026, excluding the Free Tier.

Assumptions:
- **Ingest:** 100 hours (6,000 minutes) per month of 1080p, 30 fps H.264 source, as 600 assets of 10 minutes
  each, averaging 10 Mbps.
- **Ladder:** the `hd` tier writes up to 6 Automated ABR renditions (up to 6 Mbps); we assume 4 HD and 2 SD,
  which is 10 normalized minutes per source minute. MediaConvert bills Automated ABR at the Professional
  tier, multi-pass HQ rate.
- **Delivery:** 5 TB per month from CloudFront to viewers in North America.
- **Excluded:** audio-only and thumbnail outputs, data transfer between services, and requests. S3 storage
  is the first month only; it grows each month you keep the outputs.

| AWS service | Dimensions | Cost [USD] |
|---|---|---|
| AWS Elemental MediaConvert | 60,000 normalized minutes at $0.012 (Professional tier, multi-pass HQ, AVC, <= 30 fps) | $720.00 |
| Amazon CloudFront | 5,120 GB data transfer out at $0.085/GB, about 2.3 million HTTPS requests | $437.00 |
| Amazon S3 | About 1.2 TB S3 Standard (450 GB source + 750 GB outputs) at $0.023/GB-month | $28.00 |
| Amazon CloudWatch | 1 dashboard, 8 alarms, execution logs | $5.00 |
| AWS Step Functions (Standard) | About 18,000 state transitions (about 30 per asset) at $0.025 per 1,000 | $0.45 |
| Amazon DynamoDB, Amazon SNS, Amazon SQS, Amazon EventBridge | On-demand table, about 1,200 notifications, S3 events | < $1.00 |
| **Total** | | **about $1,190 per month** |

MediaConvert and CloudFront dominate. To lower them, cap renditions in the job templates, choose a `priceClass` that
excludes the higher-cost edge Regions, and set `destinationRetentionDays` so outputs don't accumulate. Model your own workload with
the [AWS Pricing Calculator](https://calculator.aws/) and the
[MediaConvert pricing page](https://aws.amazon.com/mediaconvert/pricing/).

## Quotas and limits

AWS Elemental MediaConvert account limits, per Region:

- **On-demand queue concurrency:** 200 jobs in us-east-1, us-west-2 and eu-west-1; 100 elsewhere.
- **`CreateJob` rate:** 5 requests/second, burst of 100.

The Process stage (the transcode workflow on level 1) submits one encode per execution and retries `MediaConvert.TooManyRequestsException`
with exponential backoff. For sustained high volume, raise the quotas in the
[Service Quotas console](https://console.aws.amazon.com/servicequotas/) or use a reserved queue. See the
[MediaConvert quotas reference](https://docs.aws.amazon.com/general/latest/gr/mediaconvert.html).

## Next steps

- **Step up a level:** see [Choose your level](#choose-your-level); each step is one setting and one deploy.
- **Operate it from a browser:** deploy the [Operator CMS](source/cms/README.md) for upload,
  catalog, playback, quality metrics and re-drive.
- **Serve a custom domain** with a `TLSv1.2_2021` minimum: set `domainName` and `certificateArn`.
- **Restrict access:** choose "Who can watch" in `scripts/configure.sh` (CloudFront geo restriction, the
  WAF allow-list, or your own WebACL through `wafWebAclArn`), and add token-protected playback (see [Media delivery is public by default](#media-delivery-is-public-by-default)).
- **Turn on feature flags** for packaging, ad markers, captions or per-frame quality metrics (see
  [Configuration](#configuration)).
- **Integrate downstream systems** with `enableSqs=true`, or subscribe to the SNS topic.
- **Control storage costs** with `destinationRetentionDays` and `archiveSource`.

## Uninstall

The same steps work at every level. Remove the Operator CMS add-on and level 4 companion modules first, then the core stack. Before deleting the WAF stack, detach its WebACL:
choose another "Who can watch" option in `scripts/configure.sh` (or clear `WAF_WEB_ACL_ARN`) and redeploy
the core stack. CloudFormation can't delete a WebACL that a distribution still uses.

```bash
(cd source/cms/backend && npx cdk destroy <stackName>-cms -c vodStackName=<stackName>)
(cd source/modules/waf && npm run cdk -- destroy --all)     # only if you deployed the WAF stack (us-east-1)
(cd source/core && npm run cdk -- destroy VideoOnDemand)
```

**Buckets and workflow logs are retained on purpose.** The source, destination and logging buckets and the
state-machine log groups use a `RETAIN` removal policy, so `cdk destroy` never deletes media or execution
history; buckets keep incurring storage charges until you delete them (log groups expire after one year).
For a demo deployment you can lose, empty and delete them (destructive, deletes all objects):

```bash
for B in <SourceBucket> <DestinationBucket> <LoggingBucket>; do
  aws s3 rm "s3://$B" --recursive && aws s3 rb "s3://$B"
done
```

If versioning is enabled, delete the remaining object versions first.

## Known limitations

- **No in-place upgrade from v6.** v7 deploys as a new stack with no automated data or asset migration:
  playback URLs change (single CMAF path), MediaPackage VOD is removed, and the DynamoDB schema differs,
  so don't point v7 at v6 data. Stand v7 up next to v6, re-ingest and validate playback, cut viewers
  over, then decommission v6 (its buckets are retained).
- **Captions in CMAF are WebVTT and IMSC only**; 608/708 passthrough and burn-in are not available in a
  CMAF output group.
- **Input contract:** any container and codec that
  [MediaConvert supports as input](https://docs.aws.amazon.com/mediaconvert/latest/ug/reference-codecs-containers-input.html).
  The workflow stops before encoding when MediaConvert can't probe the file (corrupt or unsupported
  container) or the file has no video track (for example audio-only): the asset is marked `Error`, with
  `errorStage` and `errorMessage` on its DynamoDB item, and the SNS failure notification is sent. Other
  sources are encoded as-is to 8-bit SDR, progressive (H.264 for SD and HD, HEVC Main for UHD): HDR or 10-bit sources are not tone-mapped and
  interlaced sources are not deinterlaced, so check their output or convert them before upload.
- **Single-Region** by design (CloudFront is global).
- **Not included:** progressive MP4, VMAP and DASH-manifest SSAI conditioning (SSAI is HLS/TS only),
  per-title encoding (the tier is chosen by probed height), content protection (DRM / encryption) and AI
  enrichment.

## Security

- **Private origin.** The S3 origin is reachable only through CloudFront (Origin Access Control).
- **Least-privilege IAM.** Every role is hand-authored and scoped to specific ARNs: MediaConvert
  `GetJob` / `CancelJob` are tag-scoped to `SolutionId=SO9674`, every job is tagged with it, and
  `iam:PassRole` is constrained to `mediaconvert.amazonaws.com`. Service-role trust policies carry `aws:SourceAccount` /
  `aws:SourceArn` conditions against the confused-deputy problem.
- **Transport and storage.** CloudFront redirects to HTTPS and adds the managed CORS + security-headers
  policy (HSTS, `X-Content-Type-Options`); S3 and DynamoDB are encrypted at rest. CloudFront fixes the
  TLS policy of the default `*.cloudfront.net` domain at TLSv1, so for production set `domainName` +
  `certificateArn` to serve a custom domain with a `TLSv1.2_2021` minimum.
- **Secrets** resolve from Secrets Manager at deploy time (`{{resolve:secretsmanager:...}}`) and never
  appear in source, context or templates.
- **Gates.** cdk-nag (`AwsSolutionsChecks`) runs on every synth with zero unsuppressed findings; each
  suppression carries a reason in the code.

### Media delivery is public by default

Anyone with a playback URL can fetch the output: manifests, segments, thumbnails, posters and
quality-metrics reports. Asset paths are unguessable SHA-256 guids, but a shared URL works for anyone, and
CORS allows every origin so any web player can embed the stream. That suits public content. For premium,
licensed or embargoed content, add access control at the edge:

- **Token-protected playback.** [Secure Media Delivery at the Edge on AWS](https://docs.aws.amazon.com/solutions/secure-media-delivery-at-the-edge-on-aws/)
  adds per-viewer, expiring playback tokens validated at CloudFront, with session revocation. Put it in
  front of this stack's distribution for any content that should not be freely shareable.
- **AWS WAF.** The included WAF allow-list blocks by default and lets only listed countries and IPv4
  ranges through (see [Configuration](#configuration)). For rate limiting and managed rule groups,
  attach your own CLOUDFRONT-scope WebACL with `wafWebAclArn`. `geoRestriction` covers territorial
  licensing without a WAF.
- **Content protection.** DRM is not included (see [Known limitations](#known-limitations)).

### Your responsibilities

This guidance secures the resources it creates. The account it runs in is yours to secure. Before
production use, turn on:

- **AWS CloudTrail** (all Regions, log file validation) for an audit trail of API activity.
- **Amazon GuardDuty** and **AWS Security Hub** for threat detection and posture findings.
- **AWS Config** for configuration history and drift.
- An **incident response** process: who receives the SNS failure alerts, and how to contain a leaked
  playback URL or compromised operator account (disable the Cognito user, invalidate the CloudFront path).

The Operator CMS has its own posture; see its [security notes](source/cms/README.md#security-notes).

To report a security issue, see [SECURITY.md](SECURITY.md).

## Revisions

See [CHANGELOG.md](CHANGELOG.md) for the release history (Keep a Changelog format, Semantic Versioning).

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) for build, test and design-guardrail details. Licensed under the
Apache License, Version 2.0; see [LICENSE.txt](LICENSE.txt).

## Notices

*Customers are responsible for making their own independent assessment of the information in this
Guidance. This Guidance: (a) is for informational purposes only, (b) represents AWS current product
offerings and practices, which are subject to change without notice, and (c) does not create any
commitments or assurances from AWS and its affiliates, suppliers or licensors. AWS products or services
are provided "as is" without warranties, representations, or conditions of any kind, whether express or
implied. AWS responsibilities and liabilities to its customers are controlled by AWS agreements, and this
Guidance is not part of, nor does it modify, any agreement between AWS and its customers.*

*This is sample code, for non-production usage. You should work with your security and legal teams to
meet your organizational security, regulatory and compliance requirements before deployment.*
