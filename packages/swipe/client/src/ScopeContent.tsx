import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { APP_ACTION_LABELS, type AppAction } from '../../shared/app';
import { Icon } from './Icon';
import { InsertPanel } from './InsertPanel';
import type { VersionPayload } from './redesignClient';
import { panelStyles } from './redesignPanelStyles';
import type { PickImage } from './ReferenceInputs';
import type { SwipeImpl, SwipeMeta } from './types';

type ScopeContentProps = {
  meta: SwipeMeta;
  serverUrl: string;
  metroOrigin: string | null;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
  pickImage?: PickImage;
  mobbinEnabled: boolean;
  instanceCount: number;
  scopeWhole: boolean;
  onToggleWhole: () => void;
  insertOpen: boolean;
  insertBlocked: boolean;
  onInsertOpenChange: (open: boolean) => void;
  onInsertShowingChange: (showing: boolean) => void;
  appLoading?: boolean;
  appError?: string | null;
  onAppAction?: (kind: AppAction) => void;
};

// Scope: this component (with Add component) or the whole app (Theme, Navigation, New screen).
export function ScopeContent({
  meta,
  serverUrl,
  metroOrigin,
  prepareVersion,
  pickImage,
  mobbinEnabled,
  instanceCount,
  scopeWhole,
  onToggleWhole,
  insertOpen,
  insertBlocked,
  onInsertOpenChange,
  onInsertShowingChange,
  appLoading,
  appError,
  onAppAction,
}: ScopeContentProps) {
  return (
    <View style={panelStyles.toolContent} testID="scope-content" pointerEvents="box-none">
      <View style={[panelStyles.row, styles.scopeRow]}>
        <Text style={styles.scopeInfo}>All {instanceCount}</Text>
        {!scopeWhole && !insertOpen ? (
          <Pressable
            testID="scope-add-component"
            accessibilityRole="button"
            accessibilityLabel="Add component"
            accessibilityState={{ disabled: insertBlocked }}
            style={[styles.addComponentButton, insertBlocked && panelStyles.sendDisabled]}
            disabled={insertBlocked}
            onPress={() => onInsertOpenChange(true)}
          >
            <Text style={styles.addComponentText}>Add component</Text>
          </Pressable>
        ) : null}
        <Pressable
          testID="scope-whole-app"
          accessibilityRole="button"
          accessibilityLabel="Whole app"
          accessibilityState={{ selected: scopeWhole }}
          style={[panelStyles.iconButton, scopeWhole && panelStyles.iconButtonActive]}
          onPress={() => onToggleWhole()}
        >
          <Icon name="scope" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
      {!scopeWhole && insertOpen ? (
        <InsertPanel
          meta={meta}
          serverUrl={serverUrl}
          metroOrigin={metroOrigin}
          prepareVersion={prepareVersion}
          onDismiss={() => onInsertOpenChange(false)}
          onVersionsShowingChange={onInsertShowingChange}
          pickImage={pickImage}
          mobbinEnabled={mobbinEnabled}
        />
      ) : null}
      {scopeWhole ? (
        <View style={[panelStyles.row, styles.scopeRow]}>
          <Pressable
            testID="app-action-theme"
            accessibilityRole="button"
            accessibilityLabel="Theme"
            style={[panelStyles.actionIcon, styles.appIcon, panelStyles.discardButton]}
            disabled={appLoading}
            onPress={() => onAppAction?.('Theme')}
          >
            <Icon name="theme" size={20} color="#FFFFFF" />
          </Pressable>
          <Pressable
            testID="app-action-navigation"
            accessibilityRole="button"
            accessibilityLabel="Navigation"
            style={[panelStyles.actionIcon, styles.appIcon, panelStyles.discardButton]}
            disabled={appLoading}
            onPress={() => onAppAction?.('Navigation')}
          >
            <Icon name="navigation" size={20} color="#FFFFFF" />
          </Pressable>
          <Pressable
            testID="app-action-screen"
            accessibilityRole="button"
            accessibilityLabel={APP_ACTION_LABELS.Screen}
            style={[styles.addComponentButton, appLoading && panelStyles.sendDisabled]}
            disabled={appLoading}
            onPress={() => onAppAction?.('Screen')}
          >
            <Text style={styles.addComponentText}>{APP_ACTION_LABELS.Screen}</Text>
          </Pressable>
          {appLoading ? <ActivityIndicator size="small" color="#A7F3D0" testID="app-loading" /> : null}
        </View>
      ) : null}
      {appError ? (
        <Text style={panelStyles.error} testID="app-error">
          {appError}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scopeRow: {
    flexWrap: 'wrap',
  },
  appIcon: {
    minWidth: 44,
  },
  scopeInfo: {
    flexGrow: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  addComponentButton: {
    flexShrink: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  addComponentText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
});
