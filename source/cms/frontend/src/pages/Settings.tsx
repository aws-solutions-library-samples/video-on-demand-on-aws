/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 */
import { Container, ContentLayout, Header, KeyValuePairs, SpaceBetween, Toggle } from '@cloudscape-design/components';
import { useColorMode } from '../context/ColorModeContext';
import { useCapabilities } from '../context/CapabilitiesContext';
import { levelLabel } from '../lib/capabilities';

const onOff = (on: boolean) => (on ? 'On' : 'Off');

export default function Settings() {
  const { dark, setDark } = useColorMode();
  const caps = useCapabilities();
  return (
    <ContentLayout header={<Header variant="h1">Settings</Header>}>
      <SpaceBetween size="l">
        <Container header={<Header variant="h2">Appearance</Header>}>
          <SpaceBetween size="m">
            <Toggle checked={dark} onChange={({ detail }) => setDark(detail.checked)}>
              Dark mode
            </Toggle>
          </SpaceBetween>
        </Container>
        <Container
          header={
            <Header
              variant="h2"
              description="What the VOD core stack provides. Upload options follow these settings, and assets keep showing the outputs they already have. A level or feature flag change shows up within about a minute (when you return to this tab, or after a reload), without redeploying the CMS."
            >
              Core stack
            </Header>
          }
        >
          <KeyValuePairs
            columns={3}
            items={[
              { label: 'Level', value: levelLabel(caps.level) ?? 'Not reported (older core stack)' },
              { label: 'Deployment mode', value: caps.deploymentMode ?? '-' },
              ...(caps.known
                ? [
                    { label: 'Thumbnails and poster', value: onOff(caps.thumbnails) },
                    { label: 'Packaging', value: onOff(caps.packaging) },
                    { label: 'Captions', value: onOff(caps.captions) },
                    { label: 'Ad markers', value: onOff(caps.adMarkers) },
                    { label: 'Per-frame metrics', value: onOff(caps.perFrameMetrics) },
                  ]
                : []),
            ]}
          />
        </Container>
      </SpaceBetween>
    </ContentLayout>
  );
}
