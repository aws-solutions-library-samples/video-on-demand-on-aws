<!--
Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
SPDX-License-Identifier: Apache-2.0
-->

# Architecture

The architecture diagrams for Video on Demand on AWS, with the numbered steps from each diagram as text. The
images live in [`assets/`](../assets/); keep this page in step when a diagram changes. For the feature levels
and how to deploy each one, see the [README](../README.md#choose-your-level).

- [Level 1: VOD Foundation](#level-1-vod-foundation)
- [Level 2: VOD on AWS (with level 3 feature flags and level 4 extensions)](#level-2-vod-on-aws-with-level-3-feature-flags-and-level-4-extensions)
- [Operator CMS add-on](#operator-cms-add-on)

## Level 1: VOD Foundation

`DEPLOYMENT_MODE=foundation`: one AWS Step Functions state machine, `<stack>-transcode`.

![Level 1 VOD Foundation: an S3 upload triggers one Step Functions transcode state machine that probes the source, runs one MediaConvert CMAF job, records the asset in DynamoDB and notifies SNS; CloudFront delivers the output through OAC.](../assets/architecture-foundation.png)

1. Source media file is uploaded to the source Amazon S3 bucket.
2. Amazon EventBridge receives the new object event and starts the AWS Step Functions transcode state
   machine, which creates the asset record and skips duplicate uploads.
3. The state machine probes the source metadata with AWS Elemental MediaConvert and chooses a job template
   for SD, HD or UHD resolutions.
4. AWS Elemental MediaConvert job transcodes for adaptive bitrate (Automated ABR, QVBR) to CMAF HLS and DASH
   streaming content.
5. Playback URLs and metadata are recorded in Amazon DynamoDB and results sent through Amazon SNS (email).
6. Metrics are logged to Amazon CloudWatch, with alarms for operations.
7. MediaConvert writes all outputs to the Amazon S3 destination bucket, as CloudFront origin.
8. Amazon CloudFront delivers streaming content, using a global network with points of presence that cache
   content close to viewers.
9. Viewer video player loads the HLS or DASH streams, picks variants based on available network bandwidth.

Only video file types start a workflow at level 1. The job settings are JSON in
`source/core/lib/job-templates/`, applied at synth time (not MediaConvert job template resources).
CloudWatch holds the execution logs, a dashboard and five alarms (failed, timed-out, throttled and aborted
executions, and a trigger dead-letter queue alarm), all notifying the SNS topic. EventBridge keeps a 30-day
archive of upload events for replay.

## Level 2: VOD on AWS (with level 3 feature flags and level 4 extensions)

`DEPLOYMENT_MODE=full` (default): the Orchestrator state machine runs the Ingest, Process and Publish state
machines.

![Level 2 VOD on AWS: an S3 upload event starts the Step Functions Orchestrator, which runs Ingest, Process and Publish; MediaConvert runs ABR encoding and, with the packaging feature flag, a packaging job, writing to the destination S3 bucket that CloudFront delivers to players. Sources can archive to S3 Glacier; DynamoDB, SNS and CloudWatch hold state, notifications and alarms. Optional AWS WAF and AWS Elemental MediaTailor are shown alongside.](../assets/architecture-vod.png)

1. Source media file is uploaded to the source Amazon S3 bucket.
2. Amazon EventBridge receives the new object event and starts the AWS Step Functions Orchestrator state
   machine.
3. The Ingest state machine validates the request, probes the source with AWS Elemental MediaConvert and
   records the results in Amazon DynamoDB.
4. The Process state machine chooses the SD, HD or UHD encoding settings.
5. AWS Elemental MediaConvert job transcodes an adaptive bitrate ladder (Automated ABR, QVBR) and
   thumbnails, with optional captions and ad markers from sidecar metadata files.
6. With the packaging feature flag, a second MediaConvert job repackages into HLS, CMAF and DASH without
   re-encoding. Otherwise the step 5 job writes CMAF HLS and DASH directly.
7. The Publish state machine validates the outputs, optionally archives source to Amazon S3 Glacier, records
   playback URLs and metadata in DynamoDB, and sends the results through Amazon SNS (email).
8. MediaConvert writes all outputs to the destination S3 bucket, the CloudFront origin.
9. Amazon CloudFront delivers streaming content, using a global network with points of presence that cache
   content close to viewers.

Optional (level 4 companion modules):

- AWS WAF allows viewers by country or IP address and blocks all other requests.
- AWS Elemental MediaTailor inserts server-side ads at the SCTE-35 ad markers.

Notes:

- The Orchestrator runs the three stage machines as `states:startExecution.sync:2` child executions, so
  there is one execution ARN per asset and a single failure path. `workflowStatus` on the DynamoDB item
  moves `Ingest → Encoding → Complete`, or `Error` (with `errorStage` and `errorMessage`).
- Captions (`CAPTIONS_PROFILE`), ad markers (`AD_MARKERS_PROFILE`), packaging (`PACKAGING_PROFILE`) and
  per-frame quality metrics (`PER_FRAME_METRICS`) are level 3 feature flags. A sidecar is named after the full
  source key: `movie.mp4.vtt` for captions, `movie.mp4.esam.xml` for ad markers.
- The WAF allow-list is a separate stack, `<stack>-waf`, in us-east-1, attached to the core stack's
  distribution. MediaTailor SSAI is an optional integration outside this repository, is HLS only, and needs packaging and ad markers on.
- CloudWatch holds the execution logs, a dashboard and eight alarms (failed executions on each of the four
  state machines; timed-out, throttled and aborted executions on the Orchestrator; the trigger dead-letter
  queue).

## Operator CMS add-on

`DEPLOY_CMS=true`: an example web app for the VOD workflow, deployed as its own stack (`<stack>-cms`) at
any level.

![Operator CMS add-on: a CloudFront distribution serves the React web app from S3 and a Cognito-authorized API Gateway REST API at /api, whose Lambda reads the core stack's DynamoDB table and SSM parameters and re-drives failed assets through the core workflow; browsers upload to the source bucket with Cognito identity pool credentials.](../assets/architecture-cms.png)

1. An operator opens the Operator CMS, an example web app for the VOD workflow, in a browser.
2. Amazon CloudFront serves the web app and routes API calls under `/api` to Amazon API Gateway.
3. The operator signs in with Amazon Cognito (MFA required by default in prod). Short-lived Cognito identity
   pool credentials let the browser upload source videos straight to the VOD source S3 bucket, which starts
   the workflow.
4. A private Amazon S3 bucket holds the web app, served only through CloudFront, secured with Origin Access
   Control.
5. Amazon API Gateway checks the Cognito token on every request before it reaches the API.
6. AWS Lambda functions find the VOD stack through its SSM parameters and serve the catalog, asset details,
   quality metrics and thumbnails.
7. A failed asset can be re-driven: Lambda starts the VOD workflow in AWS Step Functions again for the same
   source.
8. Amazon DynamoDB holds the VOD job table, which Lambda reads for asset status and playback URLs.

Re-drive starts the transcode state machine at level 1 and the Orchestrator at level 2 and above. The CMS
reads the core stack's level and capabilities at run time, so a level change needs no CMS redeploy, except
toggling `PACKAGING_PROFILE` (or `PER_FRAME_METRICS` while packaging is on). See the
[Operator CMS README](../source/cms/README.md).
