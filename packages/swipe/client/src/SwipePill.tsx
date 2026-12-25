import { Children, type ReactNode } from 'react';
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderHandlers,
  type ViewStyle,
} from 'react-native';
import { adjustableProps } from './adjustable';
import { Icon } from './Icon';
import { pillContentOrder, type Dock } from './menuState';
import type { PillTool } from './pillState';
import {
  PILL_GAP,
  PILL_HANDLE_HEIGHT,
  PILL_PADDING,
  PILL_TOOL_BUTTONS,
  PILL_TOOLBAR_HEIGHT,
} from './redesignPanelLayout';
import { PANEL, PILL_INSET, panelStyles } from './redesignPanelStyles';
import { useScrollWhenTall } from './useScrollWhenTall';

type PillToolbarProps = {
  activeTool: PillTool | null;
  onPress: (tool: PillTool) => void;
};

export function PillToolbar({ activeTool, onPress }: PillToolbarProps) {
  return (
    <View style={styles.toolbar} testID="pill-toolbar" pointerEvents="box-none">
      {PILL_TOOL_BUTTONS.map(({ tool, icon, label }) => {
        const selected = activeTool === tool;
        return (
          <Pressable
            key={tool}
            testID={`tool-${tool.toLowerCase()}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected, expanded: selected }}
            style={[styles.toolButton, selected && panelStyles.toolButtonActive]}
            onPress={() => onPress(tool)}
          >
            <Icon name={icon} size={22} color="#FFFFFF" />
          </Pressable>
        );
      })}
    </View>
  );
}

type PillContentProps = {
  maxHeight: number;
  backgroundPanHandlers: GestureResponderHandlers;
  children: ReactNode;
};

// The open tool's content. It scrolls only when it is taller than maxHeight, so
// sliders and the color wheel keep their vertical drags the rest of the time.
export function PillContent({ maxHeight, backgroundPanHandlers, children }: PillContentProps) {
  const { scrolls, scrollProps } = useScrollWhenTall(maxHeight);
  if (Children.toArray(children).length === 0) return null;
  return (
    <ScrollView
      testID="pill-content"
      style={[styles.content, { maxHeight }]}
      contentContainerStyle={styles.contentRows}
      {...scrollProps}
    >
      {scrolls ? null : <View style={StyleSheet.absoluteFill} {...backgroundPanHandlers} />}
      {children}
    </ScrollView>
  );
}

type SwipePillProps = {
  dock: Dock;
  onMoveDock: (dock: Dock) => void;
  anchorStyle: Pick<ViewStyle, 'top' | 'bottom'>;
  pillX: Animated.Value;
  pillY: Animated.Value;
  contentMaxHeight: number;
  onHeightChange: (height: number) => void;
  backgroundPanHandlers: GestureResponderHandlers;
  handlePanHandlers: GestureResponderHandlers;
  toolbar: ReactNode;
  children: ReactNode;
};

// The draggable pill: a grab handle, the toolbar, and the open tool's content.
// The toolbar sits on the edge away from the screen edge it docks to.
export function SwipePill({
  dock,
  onMoveDock,
  anchorStyle,
  pillX,
  pillY,
  contentMaxHeight,
  onHeightChange,
  backgroundPanHandlers,
  handlePanHandlers,
  toolbar,
  children,
}: SwipePillProps) {
  const toolbarFirst = pillContentOrder(dock)[0] === 'toolbar';
  return (
    <View style={[styles.bottomChrome, anchorStyle]} pointerEvents="box-none">
      <Animated.View
        style={[styles.pill, { transform: [{ translateX: pillX }, { translateY: pillY }] }]}
        testID="swipe-pill"
        onLayout={(event) => onHeightChange(Math.round(event.nativeEvent.layout.height))}
      >
        <View style={StyleSheet.absoluteFill} testID="pill-background" {...backgroundPanHandlers} />
        <View
          testID="pill-handle"
          {...adjustableProps((direction) => onMoveDock(direction === 1 ? 'top' : 'bottom'))}
          accessibilityLabel="Move Swipe menu"
          accessibilityValue={{ text: dock === 'top' ? 'Top of the screen' : 'Bottom of the screen' }}
          hitSlop={{ top: 12, bottom: 12, left: 40, right: 40 }}
          style={styles.grabHandle}
          {...handlePanHandlers}
        >
          <View style={styles.grabBar} />
        </View>
        {toolbarFirst ? toolbar : null}
        <PillContent maxHeight={contentMaxHeight} backgroundPanHandlers={backgroundPanHandlers}>
          {children}
        </PillContent>
        {toolbarFirst ? null : toolbar}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bottomChrome: {
    position: 'absolute',
    left: PILL_INSET,
    right: PILL_INSET,
    zIndex: 30,
  },
  pill: {
    padding: PILL_PADDING,
    borderRadius: 24,
    backgroundColor: PANEL,
    gap: PILL_GAP,
  },
  content: {
    flexGrow: 0,
  },
  contentRows: {
    gap: PILL_GAP,
  },
  grabHandle: {
    height: PILL_HANDLE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#4B5563',
  },
  toolbar: {
    flexDirection: 'row',
    gap: 8,
  },
  toolButton: {
    flex: 1,
    height: PILL_TOOLBAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: '#1F2937',
  },
});
