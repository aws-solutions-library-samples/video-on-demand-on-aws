/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Documentation > State Machines: operator reference for the Step Functions state machines that process
 * every asset, for the core stack's level (from useCapabilities): one Transcode machine at level 1 (VOD
 * Foundation), four at level 2+ (Orchestrator -> Ingest -> Process -> Publish). An unknown level (older
 * core stack) shows the four. At level 1 the level 2 machines follow under "After a step up", with their
 * execution graphs, so operators can see what level 2 adds. The execution-graph screenshots under /public are
 * illustrative only, captured from a single successful level 2 run; see the callout below.
 */
import { Alert, Box, Container, ContentLayout, Header, SpaceBetween } from '@cloudscape-design/components';
import DocImage from '../components/DocImage';
import { useCapabilities } from '../context/CapabilitiesContext';
import { levelLabel } from '../lib/capabilities';

interface StageDoc {
  id: string;
  title: string;
  /** Example execution graph (a screenshot in /public). */
  image: string;
  description: string;
}

/** Level 1 (VOD Foundation): the single `<stack>-transcode` state machine. */
const FOUNDATION_STAGES: StageDoc[] = [
  {
    id: 'transcode',
    title: 'Transcode',
    image: '/stepfunctions_graph (transcode).png',
    description:
      'The single per-asset execution at level 1 (VOD Foundation). Derives the same deterministic guid and ' +
      'creates the DynamoDB item up front (a duplicate S3 event short-circuits to "Duplicate Skipped"), probes ' +
      'the source with MediaConvert, chooses the SD / HD / UHD tier from the probed height, runs one ' +
      'MediaConvert job (CMAF HLS + DASH, Automated ABR) and records the playback URLs. One failure path ' +
      'records the error on the item and sends the SNS failure notice. The item, the <guid>/ output layout ' +
      'and the playback URLs match level 2, so stepping up keeps every asset.',
  },
];

const STAGES: StageDoc[] = [
  {
    id: 'orchestrator',
    title: 'Orchestrator',
    image: '/stepfunctions_graph.png',
    description:
      'The single per-asset execution and source of truth. Derives a deterministic guid, creates the ' +
      'DynamoDB item up front (a duplicate S3 event short-circuits to a benign "Duplicate Skipped"), then ' +
      'runs Ingest, Process, and Publish in turn as nested child executions. A single Catch on each child ' +
      'routes any failure to one centralized error record + notification.',
  },
  {
    id: 'ingest',
    title: 'Ingest',
    image: '/stepfunctions_graph (ingest).png',
    description:
      'Validates the incoming metadata, then probes the source with MediaConvert to read its video ' +
      'properties (resolution, etc.) and attaches the result to the asset record.',
  },
  {
    id: 'process',
    title: 'Process',
    image: '/stepfunctions_graph (process).png',
    description:
      'Chooses the SD / HD / UHD job template from the probed source height, then runs the MediaConvert ' +
      'transcode job (CMAF HLS + DASH, Automated ABR) and records the resulting outputs and playback URLs.',
  },
  {
    id: 'publish',
    title: 'Publish',
    image: '/stepfunctions_graph (publish).png',
    description:
      'Validates the encode output, tags the source for archival per the configured retention policy, and ' +
      'records the asset as Complete — with best-effort SNS/SQS notifications.',
  },
];

function StageContainer({ stage }: { stage: StageDoc }) {
  return (
    <Container header={<Header variant="h2">{stage.title}</Header>}>
      <SpaceBetween size="s">
        <Box>{stage.description}</Box>
        <DocImage src={stage.image} alt={`${stage.title} state machine, example graph from a successful execution`} />
      </SpaceBetween>
    </Container>
  );
}

export default function DocsStateMachines() {
  const { level, deploymentMode } = useCapabilities();
  const foundation = deploymentMode === 'foundation' || level === 1;
  const stages = foundation ? FOUNDATION_STAGES : STAGES;
  const label = levelLabel(level);
  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={`${foundation ? 'The Step Functions state machine' : 'The four Step Functions state machines'} behind every asset${label ? ` (${label})` : ''}.`}
        >
          Workflow
        </Header>
      }
    >
      <SpaceBetween size="l">
        <Container header={<Header variant="h2">Overview</Header>}>
          {foundation ? (
            <Box>
              Every uploaded asset runs through one <b>Transcode</b> state machine (
              <code>&lt;stack&gt;-transcode</code>): upload to CMAF HLS + DASH to CloudFront. All workflow state
              (status, errors, outputs) is tracked on the asset's DynamoDB item, visible on each asset's detail
              page. Stepping up to level 2 (VOD on AWS) replaces it with the Orchestrator and its Ingest, Process
              and Publish stages, in place.
            </Box>
          ) : (
          <SpaceBetween size="s">
            <Box>
              Every uploaded asset runs through one parent <b>Orchestrator</b> state machine, which in turn
              runs three stage state machines — <b>Ingest</b>, <b>Process</b>, and <b>Publish</b> — as nested
              child executions. All workflow state (status, errors, outputs) is tracked on the asset's
              DynamoDB item, visible on each asset's detail page.
            </Box>
            <Alert type="warning" header="Examples only">
              The execution-graph screenshots below are captured from a single <b>successful</b> run of each
              state machine. They illustrate the happy path only — they do not show retry/backoff behavior,
              the error (<code>Catch</code>) branches, or the optional feature branches (ad markers,
              captions, packaging) that only appear when those feature flags are on. Treat them as a
              reference for how a normal, successful asset flows through the pipeline, not as an exhaustive
              map of every possible execution.
            </Alert>
          </SpaceBetween>
          )}
        </Container>

        {stages.map((stage) => (
          <StageContainer key={stage.id} stage={stage} />
        ))}

        {foundation && (
          <SpaceBetween size="l">
            <Header
              variant="h2"
              description="Stepping up to level 2 (VOD on AWS) replaces the Transcode machine with these four, in place. The graphs are examples from one successful level 2 run (happy path only)."
            >
              After a step up: level 2 state machines
            </Header>
            {STAGES.map((stage) => (
              <StageContainer key={stage.id} stage={stage} />
            ))}
          </SpaceBetween>
        )}
      </SpaceBetween>
    </ContentLayout>
  );
}
