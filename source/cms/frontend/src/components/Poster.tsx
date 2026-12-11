/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Shared 16:9 poster frame with a CSS-only fallback. Renders the poster image when present and loading;
 * on a missing/404'd source (level 1 and THUMBNAILS_PROFILE=OFF make no poster) it shows a gradient block with a
 * hairline edge and a centered Cyan play button (no image asset), visible on both the dark and light page. Used by the Portal VideoCard and the asset-detail hero. Cloudscape/inline only.
 */
import { type CSSProperties, useState } from 'react';
import { BRAND_CYAN_400, BRAND_GRAY_850, PLACEHOLDER_BACKGROUND, PLACEHOLDER_BORDER } from '../theme/tokens';

/** 16:9 frame shared by the image and the placeholder so both keep the same footprint. */
const FRAME_STYLE: CSSProperties = {
  position: 'relative',
  width: '100%',
  aspectRatio: '16 / 9',
  borderRadius: 8,
  overflow: 'hidden',
  background: BRAND_GRAY_850,
};

const IMG_STYLE: CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' };

export default function Poster({ src }: { src?: string | null }) {
  const [broken, setBroken] = useState(false);

  if (!src || broken) {
    return (
      <div
        style={{
          ...FRAME_STYLE,
          background: PLACEHOLDER_BACKGROUND,
          border: PLACEHOLDER_BORDER,
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
        aria-hidden="true"
      >
        <span
          style={{
            width: 56,
            height: 56,
            borderRadius: '50%',
            border: `2px solid ${BRAND_CYAN_400}`,
            background: 'rgba(0, 0, 0, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '1.5rem',
            lineHeight: 1,
            paddingLeft: 4,
            boxSizing: 'border-box',
            color: BRAND_CYAN_400,
          }}
        >
          ▶
        </span>
      </div>
    );
  }
  return (
    <div style={FRAME_STYLE}>
      <img src={src} alt="" loading="lazy" style={IMG_STYLE} onError={() => setBroken(true)} />
    </div>
  );
}
