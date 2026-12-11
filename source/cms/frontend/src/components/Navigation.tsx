/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Side navigation, grouped by the operator workflow as collapsible sections: 1 · Ingest (upload) ->
 * 2 · Process (assets moving through the pipeline, with a "Needs attention" view of failed ones) ->
 * 3 · Publish (the viewer portal); then Labs (enabled extensions' preview features, collapsed; omitted when
 * there are none) and Documentation
 * (collapsed). The deployment (stack, Region, level) sits at the bottom of the panel below a separator.
 * Settings lives in the top-bar user menu.
 */
import { Badge, SideNavigation, StatusIndicator, type SideNavigationProps } from '@cloudscape-design/components';
import { useLocation, useNavigate } from 'react-router-dom';
import { useFailedAssetCount, type FailedAssetCount } from '../hooks/useFailedAssetCount';
import DeploymentContext from './DeploymentContext';
import { CHROME_HEIGHT } from '../theme/tokens';
import { useExtensions } from '../context/ExtensionsContext';

export const NEEDS_ATTENTION_HREF = '/assets?status=Error';

function needsAttentionInfo(failed: FailedAssetCount | null) {
  if (!failed) return undefined;
  if (!failed.count) return <StatusIndicator type="success">0</StatusIndicator>;
  return <Badge color="red">{failed.more ? `${failed.count}+` : failed.count}</Badge>;
}

// The open/closed state an operator chose for each section, kept for the session (also across a remount of
// the nav), so following a link never collapses the section it is in. Documentation starts collapsed, except
// on a docs page: an explicit defaultExpanded=false would otherwise stop Cloudscape auto-expanding the section
// that holds the active link.
const sectionExpanded = new Map<string, boolean>();
const expanded = (text: string, fallback: boolean) => sectionExpanded.get(text) ?? fallback;

function items(
  failed: FailedAssetCount | null,
  labsItems: { text: string; href: string }[],
  onDocsPage: boolean,
): SideNavigationProps.Item[] {
  return [
    {
      type: 'section',
      text: '1 · Ingest',
      defaultExpanded: expanded('1 · Ingest', true),
      items: [{ type: 'link', text: 'Upload media', href: '/upload' }],
    },
    {
      type: 'section',
      text: '2 · Process',
      defaultExpanded: expanded('2 · Process', true),
      items: [
        { type: 'link', text: 'All assets', href: '/assets' },
        { type: 'link', text: 'Needs attention', href: NEEDS_ATTENTION_HREF, info: needsAttentionInfo(failed) },
      ],
    },
    {
      type: 'section',
      text: '3 · Publish',
      defaultExpanded: expanded('3 · Publish', true),
      items: [{ type: 'link', text: 'Viewer portal', href: '/portal' }],
    },
    { type: 'divider' },
    // Labs: preview features contributed by enabled extensions; the base console has none, so no section.
    ...(labsItems.length > 0
      ? ([
          {
            type: 'expandable-link-group',
            text: 'Labs (preview)',
            href: labsItems[0].href,
            items: labsItems.map((item) => ({ type: 'link', text: item.text, href: item.href })),
          },
          { type: 'divider' },
        ] satisfies SideNavigationProps.Item[])
      : []),
    {
      type: 'section',
      text: 'Documentation',
      defaultExpanded: onDocsPage || expanded('Documentation', false),
      items: [
        { type: 'link', text: 'Architecture', href: '/docs/architecture' },
        { type: 'link', text: 'Workflow', href: '/docs/state-machines' },
        { type: 'link', text: 'Sidecar files', href: '/docs/metadata' },
      ],
    },
  ];
}

/** The nav href that should show as active for the current location. */
function activeHref(pathname: string, search: string): string {
  if (pathname === '/assets' && new URLSearchParams(search).get('status') === 'Error') return NEEDS_ATTENTION_HREF;
  if (pathname.startsWith('/portal')) return '/portal';
  if (pathname.startsWith('/assets')) return '/assets';
  return pathname;
}

/** Router-driven Cloudscape side navigation; active item follows the current path. */
export default function Navigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const failed = useFailedAssetCount();
  const labsItems = useExtensions().flatMap((ext) => ext.labsNavItems ?? []);
  return (
    // Column filling the panel so the deployment footer is pinned to the bottom (it follows the items when
    // the panel is shorter than the nav).
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: `calc(100vh - ${CHROME_HEIGHT}px)` }}>
      <SideNavigation
        activeHref={activeHref(location.pathname, location.search)}
        header={{ href: '/assets', text: 'VOD console' }}
        items={items(failed, labsItems, location.pathname.startsWith('/docs'))}
        onChange={({ detail }) => {
          if (detail.item.type === 'section') sectionExpanded.set(detail.item.text, detail.expanded);
        }}
        onFollow={(e) => {
          if (!e.detail.external) {
            e.preventDefault();
            navigate(e.detail.href);
          }
        }}
      />
      <div style={{ marginTop: 'auto' }}>
        <DeploymentContext />
      </div>
    </div>
  );
}
