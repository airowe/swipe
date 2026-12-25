import { useMemo, useRef } from 'react';
import { ActivityIndicator, PanResponder, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Icon } from './Icon';
import { STRIP_HEIGHT } from './redesignPanelLayout';
import { PANEL, PILL_INSET, panelStyles } from './redesignPanelStyles';

const SWIPE_THRESHOLD = 36;
const STRIP_ROW_HEIGHT = 44;

type VersionStripProps = {
  positionStyle: Pick<ViewStyle, 'top' | 'bottom'>;
  label: string;
  firstReady: string;
  canSwipe: boolean;
  onMove: (delta: number) => void;
  moreDisabled: boolean;
  onMore: () => void;
  keeping: boolean;
  onDiscard: () => void;
  onKeep: () => void;
};

// The strip under the pill while versions show: step or swipe between them, ask
// for more like the current one, discard them all, or keep the current one.
export function VersionStrip({
  positionStyle,
  label,
  firstReady,
  canSwipe,
  onMove,
  moreDisabled,
  onMore,
  keeping,
  onDiscard,
  onKeep,
}: VersionStripProps) {
  const canSwipeRef = useRef(canSwipe);
  canSwipeRef.current = canSwipe;
  const moveRef = useRef(onMove);
  moveRef.current = onMove;

  const stripPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          canSwipeRef.current && Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderRelease: (_, gesture) => {
          if (!canSwipeRef.current) return;
          if (gesture.dx <= -SWIPE_THRESHOLD) moveRef.current(1);
          else if (gesture.dx >= SWIPE_THRESHOLD) moveRef.current(-1);
        },
      }),
    [],
  );

  return (
    <View style={[styles.stripWrap, positionStyle]} pointerEvents="box-none">
      <View style={styles.strip} testID="swipe-strip" {...stripPan.panHandlers}>
        <View style={styles.stripNav}>
          <Pressable
            testID="swipe-prev"
            accessibilityRole="button"
            accessibilityLabel="Previous version"
            accessibilityState={{ disabled: !canSwipe }}
            style={styles.stripArrowButton}
            onPress={() => onMove(-1)}
          >
            <Icon name="chevron-up" size={22} color="#FFFFFF" />
          </Pressable>
          <View style={styles.stripLabelWrap}>
            <Text testID="swipe-label" style={styles.stripLabel} numberOfLines={1}>
              {label}
            </Text>
            <Text testID="swipe-first-ready" style={styles.stripSub} numberOfLines={1}>
              {firstReady}
            </Text>
          </View>
          <Pressable
            testID="swipe-next"
            accessibilityRole="button"
            accessibilityLabel="Next version"
            accessibilityState={{ disabled: !canSwipe }}
            style={styles.stripArrowButton}
            onPress={() => onMove(1)}
          >
            <Icon name="chevron-down" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={styles.stripActions}>
          <Pressable
            testID="swipe-more"
            accessibilityRole="button"
            accessibilityLabel="More like this"
            style={[styles.actionButton, styles.moreButton, moreDisabled && panelStyles.sendDisabled]}
            disabled={moreDisabled}
            onPress={onMore}
          >
            <Icon name="ask" size={20} color="#A7F3D0" />
          </Pressable>
          <Pressable
            testID="swipe-discard"
            accessibilityRole="button"
            accessibilityLabel="Discard"
            style={[styles.actionButton, panelStyles.discardButton]}
            disabled={keeping}
            onPress={onDiscard}
          >
            <Icon name="close" size={20} color="#FFFFFF" />
          </Pressable>
          <Pressable
            testID="swipe-keep"
            accessibilityRole="button"
            accessibilityLabel="Keep"
            accessibilityState={{ busy: keeping }}
            style={[styles.actionButton, panelStyles.keepButton, keeping && panelStyles.sendDisabled]}
            disabled={keeping}
            onPress={() => onKeep()}
          >
            {keeping ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="keep" size={20} color="#FFFFFF" />}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stripWrap: {
    position: 'absolute',
    left: PILL_INSET,
    right: PILL_INSET,
    zIndex: 30,
  },
  strip: {
    height: STRIP_HEIGHT,
    padding: 8,
    borderRadius: 18,
    backgroundColor: PANEL,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  stripNav: {
    height: STRIP_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stripArrowButton: {
    width: 56,
    height: STRIP_ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  stripLabelWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  stripLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  stripSub: {
    height: 14,
    color: '#9CA3AF',
    fontSize: 11,
    fontWeight: '600',
  },
  stripActions: {
    height: STRIP_ROW_HEIGHT,
    flexDirection: 'row',
    gap: 8,
  },
  actionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: STRIP_ROW_HEIGHT,
    borderRadius: 12,
  },
  moreButton: {
    backgroundColor: '#1F2937',
  },
});
