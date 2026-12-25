import { Image, StyleSheet, View, type GestureResponderHandlers } from 'react-native';
import { adjustableProps, type StepDirection } from './adjustable';
import type { OverlayFrame } from './designOverlay';
import type { ReferenceImage } from './referenceImage';
import { insertionLineY, reorderTargetIndex, type ChildBand } from './reorderDrag';
import { RESIZE_LABELS, resizeHandlePoint, type ResizeDir } from './resizeHandles';

// Layers drawn over the selected component's frame, outside the pill.

const RESIZE_HIT = 44;

type DesignOverlayProps = {
  image: ReferenceImage;
  layout: OverlayFrame;
  clip: OverlayFrame;
  opacity: number;
};

export function DesignOverlay({ image, layout, clip, opacity }: DesignOverlayProps) {
  return (
    <View
      pointerEvents="none"
      testID="design-overlay-clip"
      style={[
        styles.designOverlay,
        {
          left: clip.left,
          top: clip.top,
          width: clip.width,
          height: clip.height,
          overflow: 'hidden',
        },
      ]}
    >
      <Image
        testID="design-overlay"
        source={{ uri: `data:${image.mimeType};base64,${image.base64}` }}
        resizeMode="cover"
        style={{
          width: layout.width,
          height: layout.height,
          opacity,
        }}
      />
    </View>
  );
}

export type ResizePan = {
  dir: ResizeDir;
  panHandlers: GestureResponderHandlers;
  onStep: (direction: StepDirection) => void;
};

type ResizeHandlesProps = {
  frame: OverlayFrame;
  pans: ResizePan[];
};

export function ResizeHandles({ frame, pans }: ResizeHandlesProps) {
  return (
    <>
      {pans.map(({ dir, panHandlers, onStep }) => {
        const point = resizeHandlePoint(dir, frame);
        return (
          <View
            key={dir}
            testID={`resize-handle-${dir}`}
            {...adjustableProps(onStep)}
            accessibilityLabel={`Resize from ${RESIZE_LABELS[dir]}`}
            accessibilityValue={{ text: `${Math.round(frame.width)} wide, ${Math.round(frame.height)} high` }}
            style={[
              styles.resizeHit,
              {
                left: point.x - RESIZE_HIT / 2,
                top: point.y - RESIZE_HIT / 2,
              },
            ]}
            {...panHandlers}
          >
            <View style={styles.resizeDot} />
          </View>
        );
      })}
    </>
  );
}

type ReorderSurfaceProps = {
  frame: OverlayFrame;
  panHandlers: GestureResponderHandlers;
  labels: string[];
  onMoveDown: (position: number) => void;
};

const MOVE_DOWN = 'move-down-';

export function ReorderSurface({ frame, panHandlers, labels, onMoveDown }: ReorderSurfaceProps) {
  return (
    <View
      testID="reorder-surface"
      accessible
      accessibilityLabel="Drag to reorder"
      accessibilityValue={{ text: labels.join(', ') }}
      accessibilityActions={labels
        .slice(0, -1)
        .map((label, position) => ({ name: `${MOVE_DOWN}${position}`, label: `Move ${label} down` }))}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName.startsWith(MOVE_DOWN)) onMoveDown(Number(nativeEvent.actionName.slice(MOVE_DOWN.length)));
      }}
      style={[
        styles.reorderSurface,
        { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
      ]}
      {...panHandlers}
    />
  );
}

type ReorderInsertionProps = {
  frame: OverlayFrame;
  bands: ChildBand[];
  from: number;
  pointerY: number;
};

export function ReorderInsertion({ frame, bands, from, pointerY }: ReorderInsertionProps) {
  const target = reorderTargetIndex(from, pointerY, bands);
  const lineY = insertionLineY(from, target, bands);
  if (lineY === null) return null;
  return (
    <View
      pointerEvents="none"
      testID="reorder-insertion"
      style={[styles.reorderInsertion, { left: frame.left, top: lineY - 2, width: frame.width }]}
    />
  );
}

export function DeleteGhost({ frame }: { frame: OverlayFrame }) {
  return (
    <View
      pointerEvents="none"
      testID="delete-ghost"
      style={[
        styles.deleteGhost,
        { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  designOverlay: {
    position: 'absolute',
    zIndex: 5,
  },
  resizeHit: {
    position: 'absolute',
    zIndex: 15,
    width: RESIZE_HIT,
    height: RESIZE_HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resizeDot: {
    width: 14,
    height: 14,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: '#FF5A1F',
  },
  reorderSurface: {
    position: 'absolute',
    zIndex: 12,
  },
  reorderInsertion: {
    position: 'absolute',
    zIndex: 16,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#FF5A1F',
  },
  deleteGhost: {
    position: 'absolute',
    zIndex: 25,
    borderRadius: 6,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: '#FF5A1F',
    backgroundColor: 'rgba(250, 250, 249, 0.86)',
  },
});
