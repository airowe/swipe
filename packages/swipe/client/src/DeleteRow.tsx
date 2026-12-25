import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAnnounce } from './announce';
import { Icon } from './Icon';
import { panelStyles } from './redesignPanelStyles';

type DeleteRowProps = {
  keeping: boolean;
  error: string | null;
  onUndo: () => void;
  onKeep: () => void;
};

// Shown in the pill while a delete is pending: undo it, or keep it and write the file.
export function DeleteRow({ keeping, error, onUndo, onKeep }: DeleteRowProps) {
  useAnnounce('Delete pending. Keep it or undo it.');
  useAnnounce(error);
  return (
    <View style={panelStyles.toolContent} testID="delete-row" pointerEvents="box-none">
      <View style={panelStyles.row}>
        <View style={[panelStyles.actionIcon, styles.deleteActive]}>
          <Icon name="delete" size={20} color="#FFFFFF" />
        </View>
        <Pressable
          testID="delete-undo"
          accessibilityRole="button"
          accessibilityLabel="Undo delete"
          style={[panelStyles.actionIcon, panelStyles.discardButton]}
          onPress={() => onUndo()}
        >
          <Icon name="undo" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="delete-keep"
          accessibilityRole="button"
          accessibilityLabel="Keep delete"
          accessibilityState={{ busy: keeping }}
          style={[panelStyles.actionIcon, panelStyles.keepButton, keeping && panelStyles.sendDisabled]}
          disabled={keeping}
          onPress={() => onKeep()}
        >
          {keeping ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="keep" size={20} color="#FFFFFF" />}
        </Pressable>
      </View>
      {error ? (
        <Text testID="delete-error" style={panelStyles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  deleteActive: {
    backgroundColor: '#DC2626',
  },
});
