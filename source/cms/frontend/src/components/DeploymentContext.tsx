/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Side-nav deployment footer (bottom of the navigation panel, below a separator): which VOD stack and Region this console
 * is operating, and its feature level ("Level 1: VOD Foundation"), so operators running several stacks can tell
 * them apart. Reads the CapabilitiesProvider, so it refreshes with the rest of the console on window focus.
 */
import { Box, SpaceBetween } from '@cloudscape-design/components';
import { useCapabilities } from '../context/CapabilitiesContext';
import { levelLabel } from '../lib/capabilities';

export default function DeploymentContext() {
  const { stackName, region, level } = useCapabilities();
  // Nothing to show until GET /config has been read.
  if (stackName == null && region == null && level == null) return null;
  const label = levelLabel(level);
  return (
    <section aria-label="Deployment">
      {/* Hairline separator in the current text colour, so it follows the light and dark themes. */}
      <hr style={{ border: 0, borderTop: '1px solid currentColor', opacity: 0.2, margin: 0 }} />
      <Box padding={{ horizontal: 'xl', vertical: 'l' }}>
        <SpaceBetween size="xxxs">
          <Box variant="awsui-key-label">Stack</Box>
          <Box fontSize="body-s">{stackName ?? 'Unknown stack'}</Box>
          <Box fontSize="body-s" color="text-status-inactive">
            {region ?? 'Unknown Region'}
          </Box>
          {label && <Box fontSize="body-s">{label}</Box>}
        </SpaceBetween>
      </Box>
    </section>
  );
}
