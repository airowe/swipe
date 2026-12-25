import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { AdjustModel, AdjustValues } from '../../shared/adjust';
import { useAnnounce } from './announce';
import { Icon } from './Icon';
import { panelStyles } from './redesignPanelStyles';
import { StyleControls } from './StyleControls';

type StyleToolContentProps = {
  componentName: string;
  loading: boolean;
  error: string | null;
  model: AdjustModel | null;
  values: AdjustValues;
  onChange: (next: AdjustValues) => void;
  keeping: boolean;
  notice: string | null;
};

export function StyleToolContent({
  componentName,
  loading,
  error,
  model,
  values,
  onChange,
  keeping,
  notice,
}: StyleToolContentProps) {
  useAnnounce(error);
  useAnnounce(notice);
  return (
    <View style={panelStyles.toolContent} testID="style-content" pointerEvents="box-none">
      {loading ? (
        <View style={panelStyles.statusRow}>
          <ActivityIndicator size="small" color="#A7F3D0" />
          <Text testID="adjust-loading" style={panelStyles.status}>
            Reading {componentName} styles…
          </Text>
        </View>
      ) : null}
      {error && !model ? (
        <Text testID="adjust-error" style={panelStyles.error}>
          {error}
        </Text>
      ) : null}
      {model ? <StyleControls model={model} values={values} onChange={onChange} disabled={keeping} /> : null}
      {notice ? (
        <Text testID="adjust-status" style={panelStyles.status}>
          {notice}
        </Text>
      ) : null}
      {error && model ? (
        <Text testID="adjust-error" style={panelStyles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

type AdjustActionsProps = {
  keeping: boolean;
  onReset: () => void;
  onDiscard: () => void;
  onKeep: () => void;
};

export function AdjustActions({ keeping, onReset, onDiscard, onKeep }: AdjustActionsProps) {
  return (
    <View style={styles.actionRow} testID="adjust-actions">
      <Pressable
        testID="adjust-reset"
        accessibilityRole="button"
        accessibilityLabel="Reset adjustments"
        style={[panelStyles.actionIcon, panelStyles.discardButton, keeping && panelStyles.sendDisabled]}
        disabled={keeping}
        onPress={onReset}
      >
        <Icon name="undo" size={20} color="#FFFFFF" />
      </Pressable>
      <Pressable
        testID="adjust-discard"
        accessibilityRole="button"
        accessibilityLabel="Discard adjustments"
        style={[panelStyles.actionIcon, panelStyles.discardButton, keeping && panelStyles.sendDisabled]}
        disabled={keeping}
        onPress={() => onDiscard()}
      >
        <Icon name="close" size={20} color="#FFFFFF" />
      </Pressable>
      <Pressable
        testID="adjust-keep"
        accessibilityRole="button"
        accessibilityLabel="Keep adjustments"
        accessibilityState={{ busy: keeping }}
        style={[panelStyles.actionIcon, panelStyles.keepButton, keeping && panelStyles.sendDisabled]}
        disabled={keeping}
        onPress={() => onKeep()}
      >
        {keeping ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="keep" size={20} color="#FFFFFF" />}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
});
