import { Pressable, View } from 'react-native';
import { Icon } from './Icon';
import type { Dock } from './menuState';
import { panelStyles } from './redesignPanelStyles';

type MoreContentProps = {
  dock: Dock;
  onMoveDock: (dock: Dock) => void;
  onCollapse: () => void;
  onHide: () => void;
  onSwipeOff?: () => void;
};

// More: where the pill docks, collapsing or hiding it, and turning Swipe off.
export function MoreContent({ dock, onMoveDock, onCollapse, onHide, onSwipeOff }: MoreContentProps) {
  return (
    <View style={panelStyles.toolContent} testID="more-content" pointerEvents="box-none">
      <View style={panelStyles.row}>
        <Pressable
          testID="more-dock-top"
          accessibilityRole="button"
          accessibilityLabel="Move to top"
          accessibilityState={{ selected: dock === 'top' }}
          style={[panelStyles.iconButton, dock === 'top' && panelStyles.iconButtonActive]}
          onPress={() => onMoveDock('top')}
        >
          <Icon name="dock-top" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="more-dock-bottom"
          accessibilityRole="button"
          accessibilityLabel="Move to bottom"
          accessibilityState={{ selected: dock === 'bottom' }}
          style={[panelStyles.iconButton, dock === 'bottom' && panelStyles.iconButtonActive]}
          onPress={() => onMoveDock('bottom')}
        >
          <Icon name="dock-bottom" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="more-collapse"
          accessibilityRole="button"
          accessibilityLabel="Collapse menu"
          style={panelStyles.iconButton}
          onPress={onCollapse}
        >
          <Icon name="collapse" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="more-hide"
          accessibilityRole="button"
          accessibilityLabel="Hide menu"
          style={panelStyles.iconButton}
          onPress={onHide}
        >
          <Icon name="hide" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="swipe-toggle"
          accessibilityRole="button"
          accessibilityLabel="Turn off Swipe"
          style={[panelStyles.iconButton, panelStyles.toolButtonActive]}
          onPress={() => onSwipeOff?.()}
        >
          <Icon name="swipe" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}
