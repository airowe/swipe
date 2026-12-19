import { useRef } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { isTap, type Point } from './gesture';
import type { InspectResult, InspectorFrame } from './inspector';

type SwipeOverlayProps = {
  selection: InspectResult | null;
  frame: InspectorFrame | null;
  missed: boolean;
  showHighlight: boolean;
  onTouchPoint: (x: number, y: number) => void;
  onDragStart?: (startPageY: number) => void;
  onDragMove?: (pageY: number) => void;
  onDragEnd?: () => void;
};

const LABEL_WIDTH = 280;
const DRAG_THRESHOLD = 8;

type TouchStart = Point & { dragging: boolean };

export function SwipeOverlay({
  selection,
  frame,
  missed,
  showHighlight,
  onTouchPoint,
  onDragStart,
  onDragMove,
  onDragEnd,
}: SwipeOverlayProps) {
  const startRef = useRef<TouchStart | null>(null);
  const handleTouch = (event: GestureResponderEvent) => {
    const touch = event.nativeEvent.touches[0] ?? event.nativeEvent;
    onTouchPoint(touch.locationX, touch.locationY);
  };
  const labelAbove = frame ? frame.top > 96 : false;
  const labelTop = frame ? (labelAbove ? frame.top - 72 : frame.top + frame.height + 8) : 0;

  return (
    <View
      testID="swipe-overlay"
      style={styles.overlay}
      pointerEvents={showHighlight ? 'auto' : 'none'}
      onStartShouldSetResponder={() => showHighlight}
      onResponderGrant={(event) => {
        startRef.current = {
          x: event.nativeEvent.pageX,
          y: event.nativeEvent.pageY,
          dragging: false,
        };
      }}
      onResponderMove={(event) => {
        const start = startRef.current;
        if (!start) return;
        const x = event.nativeEvent.pageX;
        const y = event.nativeEvent.pageY;
        if (!start.dragging) {
          const dx = Math.abs(x - start.x);
          const dy = Math.abs(y - start.y);
          if (dy > DRAG_THRESHOLD && dy >= dx) {
            start.dragging = true;
            onDragStart?.(start.y);
          } else if (dx > DRAG_THRESHOLD) {
            startRef.current = null;
            return;
          }
        }
        if (start.dragging) onDragMove?.(y);
      }}
      onResponderRelease={(event) => {
        const start = startRef.current;
        startRef.current = null;
        if (!start) return;
        if (start.dragging) {
          onDragEnd?.();
          return;
        }
        const end = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
        if (isTap(start, end)) handleTouch(event);
      }}
      onResponderTerminate={() => {
        if (startRef.current?.dragging) onDragEnd?.();
        startRef.current = null;
      }}
    >
      {selection && frame && showHighlight ? (
        <>
          <View
            pointerEvents="none"
            testID="swipe-highlight"
            style={[
              styles.highlight,
              {
                left: frame.left,
                top: frame.top,
                width: frame.width,
                height: frame.height,
              },
            ]}
          />
          <View
            pointerEvents="none"
            testID="swipe-label"
            style={[styles.label, { top: labelTop, left: Math.max(12, frame.left) }]}
          >
            <Text testID="swipe-label-name" style={styles.name}>
              {selection.meta.name}
            </Text>
            <Text testID="swipe-label-file" style={styles.file}>
              {selection.meta.relativeFile}
            </Text>
          </View>
        </>
      ) : null}
      {missed && showHighlight ? (
        <View pointerEvents="none" testID="swipe-miss" style={styles.miss}>
          <Text style={styles.missText}>No Swipe component here</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    zIndex: 1,
  },
  highlight: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#FF5A1F',
    backgroundColor: 'rgba(255, 90, 31, 0.12)',
    borderRadius: 6,
  },
  label: {
    position: 'absolute',
    width: LABEL_WIDTH,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#111827',
  },
  name: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  file: {
    color: '#A7F3D0',
    fontSize: 12,
    marginTop: 2,
  },
  miss: {
    position: 'absolute',
    top: 96,
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#111827',
  },
  missText: {
    color: '#FFFFFF',
    fontSize: 13,
  },
});
