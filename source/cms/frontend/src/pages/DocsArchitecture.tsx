/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Documentation > Architecture: the three architecture diagrams from the repository README (level 1 VOD
 * Foundation, level 2 VOD on AWS with level 3 feature flags, and the Operator CMS add-on). Each diagram
 * carries its own numbered steps. The diagrams are imported from the repo-root `assets/` folder (one source of truth with the
 * README; Vite hashes them into the build). The core stack's current level is listed first and marked.
 */
import { Badge, Box, Container, ContentLayout, Header, SpaceBetween } from '@cloudscape-design/components';
import DocImage from '../components/DocImage';
import { useCapabilities } from '../context/CapabilitiesContext';
import { levelLabel } from '../lib/capabilities';
import foundationDiagram from '../../../../../assets/architecture-foundation.png';
import fullDiagram from '../../../../../assets/architecture-vod.png';
import cmsDiagram from '../../../../../assets/architecture-cms.png';

interface ArchitectureDoc {
  id: 'foundation' | 'full' | 'cms';
  title: string;
  image: string;
  alt: string;
  note?: string;
}

const DOCS: ArchitectureDoc[] = [
  {
    id: 'foundation',
    title: 'Level 1: VOD Foundation',
    image: foundationDiagram,
    alt: 'Level 1 VOD Foundation: an S3 upload triggers one Step Functions transcode state machine that probes the source, runs one MediaConvert CMAF job, records the asset in DynamoDB and notifies SNS; CloudFront delivers the output through OAC.',
  },
  {
    id: 'full',
    title: 'Level 2: VOD on AWS (with level 3 feature flags)',
    image: fullDiagram,
    alt: 'Level 2 VOD on AWS: an S3 upload event starts the Step Functions Orchestrator, which runs Ingest, Process and Publish; MediaConvert runs ABR encoding and, with the packaging feature flag, a packaging job, writing to the destination S3 bucket that CloudFront delivers to players. Sources can archive to S3 Glacier; DynamoDB, SNS and CloudWatch hold state, notifications and alarms.',
    note: 'Level 4 companion modules (AWS WAF, AWS Elemental MediaTailor) are shown alongside; they are separate stacks.',
  },
  {
    id: 'cms',
    title: 'Operator CMS add-on (any level)',
    image: cmsDiagram,
    alt: 'Operator CMS add-on: a CloudFront distribution serves the React web app from S3 and a Cognito-authorized API Gateway REST API at /api, whose Lambda reads the core stack’s DynamoDB table and SSM parameters and re-drives failed assets through the core workflow; browsers upload to the source bucket with Cognito identity pool credentials.',
  },
];

export default function DocsArchitecture() {
  const { level, deploymentMode } = useCapabilities();
  // Which core diagram matches the deployed stack; unknown (older core stack) keeps the README order.
  const current: ArchitectureDoc['id'] | null =
    deploymentMode === 'foundation' || level === 1 ? 'foundation' : deploymentMode === 'full' || (level ?? 0) >= 2 ? 'full' : null;
  const ordered = current === 'full' ? [DOCS[1], DOCS[0], DOCS[2]] : DOCS;
  const label = levelLabel(level);
  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={`How the core stack and this console fit together${label ? `. This stack: ${label}` : ''}.`}
        >
          Architecture
        </Header>
      }
    >
      <SpaceBetween size="l">
        {ordered.map((doc) => (
          <Container
            key={doc.id}
            header={
              <Header variant="h2" info={doc.id === current || doc.id === 'cms' ? <Badge color="blue">{doc.id === 'cms' ? 'This console' : 'This stack'}</Badge> : undefined}>
                {doc.title}
              </Header>
            }
          >
            <SpaceBetween size="m">
              <DocImage src={doc.image} alt={doc.alt} />
              {doc.note && <Box color="text-body-secondary">{doc.note}</Box>}
            </SpaceBetween>
          </Container>
        ))}
      </SpaceBetween>
    </ContentLayout>
  );
}
