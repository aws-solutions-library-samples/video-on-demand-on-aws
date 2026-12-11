# Operator CMS (`cms`)

The Operator CMS is a deployable, **Cognito-authenticated** web console for the
[Video on Demand on AWS](../../README.md) pipeline. It is not a feature level but an
**add-on you can deploy at any level** (1 VOD Foundation, 2 VOD on AWS, 3 feature flags, 4 extensions). It reads
`/<stack>/DeploymentMode` and `/<stack>/Capabilities` at runtime (cached for 1 minute) and adapts to it: the caption
and ad-marker sidecar upload fields appear only when their feature flag is on, and each asset shows the outputs it
has (poster, scrub thumbnails, metrics, ad breaks), so assets made at another level keep them. A
level change needs no CMS redeploy; redeploy the CMS after toggling `PACKAGING_PROFILE`, and after toggling
`PER_FRAME_METRICS` while packaging is on. Operators browse the asset catalog, verify
playback, inspect quality metrics and ad breaks, choose a poster,
self-service upload new source media, and re-drive failed assets — all from the browser.

> **Optional companion stack, not part of the core stack.** This app deploys separately from
> `source/core` and only *reads* the VOD stack's `/<stackName>/` SSM discovery params + DynamoDB job
> table (plus two narrowly-scoped writes; see below). Because it is a distinct app, its Lambda-backed
> API does **not** affect the core stack's 0-Lambda / cdk-nag zero-findings invariants — this companion
> carries its own documented cdk-nag posture.

## What it does

- **Asset catalog + detail** — paginated, searchable list (newest first) and a per-asset detail page:
  status, source/output metadata, playback URLs, and a deep link to the Step Functions execution.
- **Integrated playback** — DASH, CMAF-HLS and HLS/TS players (`frontend/src/players/`). When the
  MediaTailor SSAI integration (optional, not in this repository) is deployed, the HLS player
  also offers the **ad-stitched (SSAI) rendition**; the toggle appears only for assets with an SSAI URL. The
  ad insertion lives in that companion stack, not here; the CMS just plays the resulting manifest via the
  optional `SsaiHlsManifestEndpointPrefix` SSM param.
- **Quality metrics** — charts the per-frame VMAF/QVBR reports (when the pipeline's
  `perFrameMetrics` feature flag is on), fetched and parsed client-side. The SHOT_CHANGE report (a 0/1
  scene-cut flag, not a quality score) is not shown.
- **Ad markers** — lists the SCTE-35 avails parsed from an asset's ESAM sidecar (when `adMarkersProfile`
  is on).
- **Poster selection** — browse the FRAME_CAPTURE scrub-bar thumbnails and pick any frame as the
  asset's poster, overriding the pipeline default (first frame). Assets made at level 2+ with thumbnails on.
- **Self-service upload** — Amplify Storage uploads directly to the VOD source bucket (per-user
  prefix), triggering the pipeline. It also writes the `<video>.json` asset metadata and, when those feature
  flags are on, the `<video>.vtt` caption and `<video>.esam.xml` ad-marker sidecars.
- **Controlled re-drive** — re-run a **failed** asset in place, behind a confirmation modal.
- **Viewer portal** — a Portal page of completed assets and a Watch page per asset (Publish in the side nav).
- **Settings** — the colour mode and the core stack's level, deployment mode and capabilities.
- **Documentation** — in-app pages for the architecture (`DocsArchitecture`), the workflow state machines for the
  deployed level (`DocsStateMachines`) and the upload sidecar files (`DocsMetadata`).

## Architecture

![Operator CMS add-on: a CloudFront distribution serves the React web app from S3 and a Cognito-authorized API Gateway REST API at /api, whose Lambda reads the core stack's DynamoDB table and SSM parameters and re-drives failed assets through the core workflow; browsers upload to the source bucket with Cognito identity pool credentials.](../../assets/architecture-cms.png)

The numbered steps are also in [docs/architecture.md](../../docs/architecture.md#operator-cms-add-on).

A **single stack** named `<vodStackName>-cms` (e.g. `VideoOnDemand-cms`) owns everything:

- **Cognito** — user pool (self sign-up off; operators are admin-created), app client, identity pool,
  and a per-user upload role scoped to `uploads/<Cognito identity ID>/*` on the VOD source bucket.
- **Authenticated read API** — API Gateway REST + a **Cognito User Pools authorizer** fronting one
  Lambda. Its role is least-privilege: `ssm:GetParameters` on `/<vodStackName>/*`, read-only DynamoDB
  on the VOD table + `/index/*`, `s3:ListBucket` on the destination bucket plus `s3:GetObject` for the
  delivered HLS multivariant playlist, and the two scoped writes below.
- **One CloudFront distribution for all browser traffic** — it serves the SPA at `/*` from a private S3
  site bucket (Origin Access Control) and the API at `/api/*` from a REGIONAL REST API (no caching;
  `Authorization` forwarded, `Host` not). A viewer-request CloudFront Function serves `/index.html` for SPA
  deep links, so the API's own 401/403/404 replies reach the browser unchanged. The `execute-api` URL
  (`DirectApiUrl` output) stays reachable for debugging and is Cognito-authed like every route.

### API routes

Every route is under `/api` on the CMS CloudFront domain (for example `https://<cms-domain>/api/assets`).

| Method + path | Purpose |
|---|---|
| `GET /api/config` | Region, VOD stack name, `deploymentMode`, `level`, `capabilities` and the enabled `extensions` (UI bootstrap). |
| `GET /api/assets` | Paginated, searchable catalog (Query on the `srcBucket-startTime-index` GSI). |
| `GET /api/assets/{guid}` | Asset detail. |
| `GET /api/assets/{guid}/quality-metrics` | Manifest of per-frame metric files (CloudFront URLs). |
| `GET /api/assets/{guid}/abr-bitrates` | Measured per-rung video-only bitrate (CMAF `.cmfv` size ÷ probe duration). Reuses the destination-bucket `s3:ListBucket` grant; no new IAM. |
| `GET /api/assets/{guid}/thumbnails` | Manifest of scrub-bar thumbnail frames (CloudFront URLs). |
| `POST /api/assets/{guid}/redrive` | **Write.** Re-run a failed asset in place. |
| `POST /api/assets/{guid}/poster` | **Write.** Set the poster to a chosen thumbnail frame. |

**Write path 1 — re-drive** (Error-only): the handler refuses anything but `workflowStatus="Error"`,
HeadObjects the source for its current version-id, `DeleteItem`s the failed record conditional on
`workflowStatus = Error` (a concurrent re-drive gets 409; so the workflow's deterministic-`guid` conditional
`PutItem` reprocesses instead of dedup-skipping), then `StartExecution`s the core stack's entry workflow, read
fresh from `/<stack>/WorkflowStateMachineArn` (the transcode machine at level 1, the Orchestrator at level 2+).
If `StartExecution` fails, the cleared record is written to the Lambda log. IAM: `dynamodb:DeleteItem` on the table, `s3:GetObject` +
`s3:ListBucket` on the source bucket (ListBucket so a missing source HEADs as a truthful 404 → clean
410, not 403), and `states:StartExecution` on exactly the two named ARNs `<stack>-orchestrator` and
`<stack>-transcode`, so a level change needs no CMS redeploy.

**Write path 2 — poster override**: validates the requested frame against a fixed filename pattern
(`frame.NNNNNNN.jpg`), reconstructs its CloudFront URL server-side (never trusts a client-supplied
URL), and `UpdateItem`s `posterUrl`. IAM: `dynamodb:UpdateItem` on the table (no S3 write — CloudFront
already serves the JPEG).

## Layout

| Path | What it is |
|------|-----------|
| `backend/` | CDK app: `bin/cms.ts`, `lib/cms-stack.ts` (the single stack), `lambda/assets/index.mjs` (the API), `lambda/quality-metrics-processor/` (packaging-mode metrics rescue, deployed only when `PACKAGING_PROFILE` and `PER_FRAME_METRICS` are both on) |
| `frontend/` | Vite + React + Cloudscape SPA: `src/pages/` (Assets, AssetDetail, Upload, Portal, Watch, Settings and the Docs* pages), `src/players/` (players), `src/components/`, `src/context/` (capabilities, extensions, colour mode), `src/lib/api.ts` (authed fetch), Amplify auth (`src/App.tsx`, `src/aws-exports.ts`) |
| `scripts/` | `deploy-all.sh` |

## Extensions

Optional features plug in without changing the base app. An installed extension (its directories below) is
enabled only when its name is listed in the repo-root `.env` `VOD_EXTENSIONS` (comma-separated, shared with the
core stack; `scripts/configure.sh` asks):

| Seam | Where | What it can add |
|------|-------|-----------------|
| CDK | `backend/extensions/<name>/index.ts` (see `backend/lib/extensions.ts`) | Its own context keys, API Lambda env + grants, extra resources, `/assets/{guid}/…` routes |
| API | `backend/lambda/assets/extensions/<name>.mjs` (see the header of `lambda/assets/index.mjs`) | `/config` fields, asset list/detail fields, search text, list filters, route handlers |
| UI | `frontend/src/extensions/<name>/index.ts(x)` (see `frontend/src/lib/extensions.ts`) | Routes, Labs navigation links, a replacement asset player, extra Upload metadata controls (`uploadMetadataExtras`) |
| Deploy | `backend/extensions/<name>/deploy-context.sh` (optional) | Extra deploy-time context for `scripts/deploy-all.sh`; the extension's own context keys already fall back to the shared `.env` |

`bin/cms.ts` reads the list (`VOD_EXTENSIONS`) from the shared `.env`, and the stack sets `CMS_EXTENSIONS` on the API Lambda (it loads only those
`.mjs` hooks) and reports the same ids on `GET /config` as `extensions`. The UI lazily loads only those
extensions after sign-in, so an extension's pages, links and player options appear exactly when its API is deployed.
A listed name that isn't installed, or an unlisted extension's own context key, fails `cdk synth`. With none
enabled the app is exactly the base console described above.

## Prerequisites

- Node.js 22+, AWS CLI v2, CDK bootstrapped in the target account/region (`npx cdk bootstrap`).
- The VOD stack already deployed in the **same account/region** (it publishes the `/<vodStackName>/`
  SSM params this app reads).

## Deploy

```bash
npm ci   # at the repo root: one install for every npm workspace (deploy-all.sh also runs it if needed)

# Deploys the <vodStackName>-cms stack, writes frontend/.env from its outputs, then builds and
# publishes the SPA (s3 sync + CloudFront invalidation). Prints the CMS URL at the end.
# args: appName environment region vodStackName. Every other setting (PACKAGING_PROFILE, PER_FRAME_METRICS,
# CMS_MFA, CMS_ALLOW_LOCALHOST, VOD_EXTENSIONS) comes from the repo-root .env; -c key=value overrides it.
scripts/deploy-all.sh vod-cms dev us-east-1 VideoOnDemand

# Create an operator (self sign-up is off; deploy-all.sh does not create one, scripts/deploy-wizard.sh does):
aws cognito-idp admin-create-user --user-pool-id <UserPoolId-from-output> --username alice \
  --user-attributes Name=email,Value=alice@example.com Name=email_verified,Value=true

# Open https://<DistributionDomainName-from-output> and sign in.
# Local dev against the deployed API:
( cd frontend && npm run dev )   # http://localhost:5174
```

**Local dev against a prod CMS.** The deployed web app calls the API on its own domain, so it needs no CORS.
The Vite dev server calls `https://<cms-domain>/api` cross-origin, so the API only accepts it when it is on the
CORS allow-list. In a `dev` CMS that list has the CMS site and the Vite dev server (`http://localhost:5174`). In a `prod`
CMS it has the CMS site only, so `npm run dev` signs in but every API call is blocked after the CORS
preflight (the Assets list stays empty, and the API access logs show only `OPTIONS 204`). To allow the dev
server against a prod CMS, opt in and redeploy the CMS:

```bash
# repo-root .env (or pass -c cmsAllowLocalhost=true to cdk deploy)
CMS_ALLOW_LOCALHOST=true
```

> **Security:** with this on, the prod API accepts calls from any page served at `http://localhost:5174`
> in a signed-in operator's browser. Use it only on a personal or test deployment. Leave it off (the
> default) for shared or customer-facing CMS deployments, and set it back to `false` and redeploy once you
> are done.

**Self-service upload** needs a CORS rule on the VOD **source** bucket for the CMS origin, because the
browser uploads directly to it. After the first deploy prints the CloudFront domain, set it on the core
stack and redeploy:

```bash
# add to the repo-root .env, then redeploy the core stack
UPLOAD_CORS_ORIGINS=https://<cms-domain>.cloudfront.net,http://localhost:5174
deployment/deploy.sh
```

Without this, uploads fail in the browser with `ERR_NETWORK` (a blocked CORS preflight).

## Adaptive bitrate ladder: reported vs measured

The asset-detail ladder shows two bitrate
columns per rung: **Reported** (the encoder's `AVERAGE-BANDWIDTH` / `BANDWIDTH`, parsed client-side
from the HLS multivariant playlist) and **Measured (video)** — the *actual* video-only bitrate the API computes
server-side (`GET /assets/{guid}/abr-bitrates`) from the delivered CMAF `.cmfv` object size ÷ source
duration (no media download; sizes come from an `s3:ListBucket` on the destination bucket, duration
from the item's `probe`). Reported `AVERAGE-BANDWIDTH` overstates the true per-rung video bitrate
because it folds in the ~128 kbps audio group — negligible at the top rung, but material at the
bottom (measured live at +5% on 1080p rising to +27% on 360p). The measured value comes from CMAF
because CMAF fMP4 is the lowest-overhead container: measuring the MPEG-TS rendition instead would add
a further +3–7% packetization overhead. **CMAF is always present to measure, in both modes:**
`packagingProfile=OFF` (the default) is a single CMAF-HLS + DASH job whose `.cmfv` files sit at `<guid>/`, and
`packagingProfile=ON` (REMUX_ALL) produces them at `<guid>/cmaf/` (job2's passthrough repackage of the
job1 TS-HLS ladder — a lossless remux, so the CMAF carries job1's identical video essence). The API
picks the right prefix automatically; a rung with no matching `.cmfv` (or missing duration) simply
shows `-` in the Measured column and the ladder falls back to reported-only.

## Security notes

- Reads, re-drive and poster changes run server-side in the API Lambda, gated by the Cognito authorizer; its
  role is least-privilege (see the API routes table above). The only AWS credentials in the browser are
  short-lived Cognito identity pool credentials for uploads, scoped to `uploads/<Cognito identity ID>/*` on
  the source bucket.
- **Sign-in** is Cognito SRP only (`USER_PASSWORD_AUTH` is off). MFA (TOTP) is configurable in every
  environment with `.env` `CMS_MFA=REQUIRED|OPTIONAL|OFF` (or `-c cmsMfa=...`; the deploy wizard asks).
  Unset, it is `REQUIRED` when `environment=prod` (the deploy wizard's default) and `OFF` otherwise
  (`scripts/deploy-all.sh` defaults to `prod`; pass `dev` or set `.env` `CMS_ENVIRONMENT=dev` for a dev stack). Changing it later updates the
  existing user pool in place. Keep `REQUIRED` for any shared or customer-facing deployment: `OPTIONAL`
  and `OFF` leave an operator account protected by its password alone.
- **Every signed-in operator has the same rights**: browse, upload (each upload starts a MediaConvert job),
  re-drive failed assets and change posters. Create accounts only for people who should have all of them.
- This is a **reference companion app**, not production-hardened. Before any internet-facing use:
  add a WAF WebACL to the CMS CloudFront distribution (the CMS has none; the WAF allow-list module covers the
  core stack's media distribution only), require MFA, and review the documented cdk-nag suppressions in
  `backend/lib/cms-stack.ts`.
