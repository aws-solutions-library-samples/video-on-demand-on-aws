/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Documentation image (architecture diagram or execution graph) with a button that opens it in the
 * browser's fullscreen mode. Used by the Architecture and Workflow documentation pages.
 */
import { useRef, useState } from 'react';
import { Box, Button, SpaceBetween } from '@cloudscape-design/components';

export default function DocImage({ src, alt }: { src: string; alt: string }) {
  const imgRef = useRef<HTMLImageElement>(null);
  // A missing image (for example a screenshot not shipped yet) renders nothing rather than a broken frame.
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  return (
    <SpaceBetween size="xs">
      <Box textAlign="right">
        <Button iconName="full-screen" ariaLabel={`View full screen: ${alt}`} onClick={() => imgRef.current?.requestFullscreen()}>
          View full screen
        </Button>
      </Box>
      <img ref={imgRef} src={src} alt={alt} loading="lazy" onError={() => setMissing(true)} style={{ maxWidth: '100%', borderRadius: 8, display: 'block' }} />
    </SpaceBetween>
  );
}
