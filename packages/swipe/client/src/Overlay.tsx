import { useRef } from 'react';
import { StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { Pressable } from 'react-native';
import { isTap, type Point } from './gesture';
import { Icon } from './Icon';
import { useBehindSheet } from './modalSheet';
import { instanceTag } from './panelText';
import type { InspectResult, InspectorFrame } from './inspector';
import { textHeight, scaledSize } from './textScale';

export type InstanceRect = { x: number; y: number; width: number; height: number };

type SwipeOverlayProps = {
  selection: InspectResult | null;
  frame: InspectorFrame | null;
  count?: number;
  otherFrames?: InstanceRect[];
  deleteMode?: boolean;
  onDelete?: () => void;
  missed: boolean;
  showHighlight: boolean;
  onTouchPoint: (x: number, y: number) => void;
  onDragStart?: (startPageY: number) => void;
  onDragMove?: (pageY: number) => void;
  onDragEnd?: () => void;
};

const TAG_WIDTH = 190;
const TAG_HEIGHT = 40;
const TAG_NAME_SIZE = 12;
const TAG_BORDER = 1;
const SCREEN_MARGIN = 12;
const DRAG_THRESHOLD = 8;

type TouchStart = Point & { dragging: boolean };

export function SwipeOverlay({
  selection,
  frame,
  count = 1,
  otherFrames = [],
  deleteMode = false,
  onDelete,
  missed,
  showHighlight,
  onTouchPoint,
  onDragStart,
  onDragMove,
  onDragEnd,
}: SwipeOverlayProps) {
  const behindSheet = useBehindSheet();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const tagHeight = Math.max(TAG_HEIGHT, textHeight(TAG_NAME_SIZE, fontScale) + 2 * TAG_BORDER);
  const tagWidth = Math.min(scaledSize(TAG_WIDTH, fontScale), windowWidth - 2 * SCREEN_MARGIN);
  const startRef = useRef<TouchStart | null>(null);
  const handleTouch = (event: GestureResponderEvent) => {
    const touch = event.nativeEvent.touches[0] ?? event.nativeEvent;
    onTouchPoint(touch.locationX, touch.locationY);
  };

  return (
    <View
      testID="swipe-overlay"
      {...behindSheet}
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
      {selection && showHighlight
        ? otherFrames.map((rect, index) => (
            <View
              key={index}
              pointerEvents="none"
              testID={`swipe-instance-outline-${index}`}
              style={[
                styles.instanceOutline,
                { left: rect.x, top: rect.y, width: rect.width, height: rect.height },
              ]}
            />
          ))
        : null}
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
            pointerEvents="box-none"
            testID="swipe-label"
            style={[
              styles.tag,
              {
                height: tagHeight,
                maxWidth: tagWidth,
                top: frame.top - tagHeight / 2,
                left: Math.max(SCREEN_MARGIN, frame.left + frame.width - tagWidth),
              },
            ]}
          >
            <Text testID="swipe-label-name" style={styles.name} numberOfLines={1}>
              {instanceTag(selection.meta.name, count)}
            </Text>
            {onDelete && !deleteMode ? (
              <Pressable
                testID="tag-delete"
                accessibilityRole="button"
                accessibilityLabel={`Delete ${selection.meta.name}`}
                style={styles.tagDelete}
                onPress={onDelete}
              >
                <Icon name="delete" size={18} color="#FFFFFF" />
              </Pressable>
            ) : null}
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
  instanceOutline: {
    position: 'absolute',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#FF5A1F',
    backgroundColor: 'rgba(255, 90, 31, 0.05)',
    borderRadius: 6,
  },
  tag: {
    position: 'absolute',
    paddingLeft: 12,
    paddingRight: 2,
    borderRadius: 10,
    backgroundColor: '#111827',
    borderWidth: TAG_BORDER,
    borderColor: '#FF5A1F',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tagDelete: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: TAG_NAME_SIZE,
    fontWeight: '800',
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
