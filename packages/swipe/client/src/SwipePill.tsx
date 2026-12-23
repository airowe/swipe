import type { ReactNode } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderHandlers,
  type ViewStyle,
} from 'react-native';
import { Icon } from './Icon';
import { pillContentOrder, type Dock } from './menuState';
import type { PillTool } from './pillState';
import { PILL_TOOL_BUTTONS } from './redesignPanelLayout';
import { PANEL, PILL_INSET, panelStyles } from './redesignPanelStyles';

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
            accessibilityState={{ selected }}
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

type SwipePillProps = {
  dock: Dock;
  anchorStyle: Pick<ViewStyle, 'top' | 'bottom'>;
  pillX: Animated.Value;
  pillY: Animated.Value;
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
  anchorStyle,
  pillX,
  pillY,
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
          accessibilityRole="adjustable"
          accessibilityLabel="Move Swipe menu"
          hitSlop={{ top: 12, bottom: 12, left: 40, right: 40 }}
          style={styles.grabHandle}
          {...handlePanHandlers}
        >
          <View style={styles.grabBar} />
        </View>
        {toolbarFirst ? toolbar : null}
        {children}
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
    padding: 8,
    borderRadius: 24,
    backgroundColor: PANEL,
    gap: 8,
  },
  grabHandle: {
    height: 20,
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
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: '#1F2937',
  },
});
