import { useState } from 'react';

export type ScrollWhenTall = {
  scrolls: boolean;
  scrollProps: {
    keyboardShouldPersistTaps: 'handled';
    scrollEnabled: boolean;
    onContentSizeChange: (width: number, height: number) => void;
  };
};

// Props for a ScrollView that only scrolls once its content is taller than
// maxHeight, so drags on the controls inside it work the rest of the time.
export function useScrollWhenTall(maxHeight: number): ScrollWhenTall {
  const [contentHeight, setContentHeight] = useState(0);
  const scrolls = contentHeight > maxHeight;
  return {
    scrolls,
    scrollProps: {
      keyboardShouldPersistTaps: 'handled',
      scrollEnabled: scrolls,
      onContentSizeChange: (_width, height) => setContentHeight(Math.floor(height)),
    },
  };
}
