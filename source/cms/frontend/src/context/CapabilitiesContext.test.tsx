/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilitiesContext, useCapabilities } from './CapabilitiesContext';
import { ALL_CAPABILITIES, resolveCapabilities } from '../lib/capabilities';
import DocsStateMachines from '../pages/DocsStateMachines';
import DocsMetadata from '../pages/DocsMetadata';
import DeploymentContext from '../components/DeploymentContext';
import { MemoryRouter } from 'react-router-dom';

// A minimal capability-gated consumer of useCapabilities().
const Poster = () => (useCapabilities().thumbnails ? <span>poster-picker</span> : null);
const Level = () => <span>{String(useCapabilities().level)}</span>;

const level1 = resolveCapabilities({
  region: null,
  stackName: 'vod',
  deploymentMode: 'foundation',
  level: 1,
  capabilities: {
    level: 1,
    deploymentMode: 'foundation',
    thumbnails: false,
    packaging: false,
    captions: false,
    adMarkers: false,
    perFrameMetrics: false,
    extensions: [],
  },
});

describe('capabilities context', () => {
  it('without a provider (config not loaded yet) shows everything', () => {
    expect(renderToStaticMarkup(<Poster />)).toContain('poster-picker');
    expect(renderToStaticMarkup(<Level />)).toContain('null');
  });

  it('shows a capability-gated component when the core stack provides it', () => {
    const html = renderToStaticMarkup(
      <CapabilitiesContext.Provider value={ALL_CAPABILITIES}>
        <Poster />
      </CapabilitiesContext.Provider>,
    );
    expect(html).toContain('poster-picker');
  });

  it('hides it at level 1 (no thumbnails)', () => {
    const html = renderToStaticMarkup(
      <CapabilitiesContext.Provider value={level1}>
        <Poster />
        <Level />
      </CapabilitiesContext.Provider>,
    );
    expect(html).not.toContain('poster-picker');
    expect(html).toContain('1');
  });

  it('the Workflow docs describe one Transcode machine at level 1 and four machines otherwise', () => {
    const one = renderToStaticMarkup(
      <CapabilitiesContext.Provider value={level1}>
        <DocsStateMachines />
      </CapabilitiesContext.Provider>,
    );
    const headings = (html: string) => [...html.matchAll(/<h2[^>]*><span[^>]*>([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(headings(one)).toEqual([
      'Overview',
      'Transcode',
      'After a step up: level 2 state machines',
      'Orchestrator',
      'Ingest',
      'Process',
      'Publish',
    ]);
    expect(one).toContain('Level 1: VOD Foundation');
    const four = renderToStaticMarkup(<DocsStateMachines />);
    expect(headings(four)).toEqual(['Overview', 'Orchestrator', 'Ingest', 'Process', 'Publish']);
  });

  it('the Sidecar files docs show each feature flag as off at level 1 and on when provided', () => {
    const off = renderToStaticMarkup(
      <MemoryRouter>
        <CapabilitiesContext.Provider value={level1}>
          <DocsMetadata />
        </CapabilitiesContext.Provider>
      </MemoryRouter>,
    );
    expect(off).toContain('Off (enable adMarkersProfile, level 3)');
    expect(off).toContain('Off (enable captionsProfile, level 3)');
    const on = renderToStaticMarkup(
      <MemoryRouter>
        <DocsMetadata />
      </MemoryRouter>,
    );
    expect(on).not.toContain('Off (enable');
  });

  it('the side-nav deployment footer reads the stack, Region and level from the provider', () => {
    expect(renderToStaticMarkup(<DeploymentContext />)).toBe('');
    const html = renderToStaticMarkup(
      <CapabilitiesContext.Provider value={{ ...level1, region: 'ap-southeast-2' }}>
        <DeploymentContext />
      </CapabilitiesContext.Provider>,
    );
    expect(html).toContain('vod');
    expect(html).toContain('ap-southeast-2');
    expect(html).toContain('Level 1: VOD Foundation');
  });
});
