/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * The core stack's capabilities for the signed-in console, from `GET /config` (getCmsConfig), read again when
 * the window regains focus (at most once a minute) so a core level change shows up without a reload. Until the config arrives, or if it cannot be read, everything is shown (ALL_CAPABILITIES),
 * so the console never blocks on it. Read with `useCapabilities()`.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getCmsConfig, refreshCmsConfig } from '../lib/api';
import type { CmsConfig } from '../types';
import { ALL_CAPABILITIES, resolveCapabilities, type ResolvedCapabilities } from '../lib/capabilities';

export const CapabilitiesContext = createContext<ResolvedCapabilities>(ALL_CAPABILITIES);

/** What the deployed core stack provides (everything, when unknown). */
export const useCapabilities = (): ResolvedCapabilities => useContext(CapabilitiesContext);

export function CapabilitiesProvider({ children }: { children: ReactNode }) {
  const [caps, setCaps] = useState<ResolvedCapabilities>(ALL_CAPABILITIES);
  useEffect(() => {
    let cancelled = false;
    let lastRead = Date.now();
    const apply = (read: Promise<CmsConfig>) =>
      read
        .then((config) => {
          if (!cancelled) setCaps(resolveCapabilities(config));
        })
        .catch((err: unknown) => {
          console.error('Could not read the core stack capabilities; keeping the current view.', err);
        });
    apply(getCmsConfig());
    const onFocus = () => {
      if (Date.now() - lastRead < 60_000) return;
      lastRead = Date.now();
      apply(refreshCmsConfig());
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  return <CapabilitiesContext.Provider value={caps}>{children}</CapabilitiesContext.Provider>;
}
