import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { useModalSheet } from './modalSheet';
import { monoFont } from './monoFont';
import type { KeptVersion } from './previewState';
import { PANEL } from './redesignPanelStyles';

type KeptCardProps = {
  kept: KeptVersion;
  bottom: number;
  onViewDiff: () => void;
  onDone: () => void;
};

// What a keep wrote: the file, how many values came from the theme, and the pull request.
export function KeptCard({ kept, bottom, onViewDiff, onDone }: KeptCardProps) {
  return (
    <View style={[styles.keptCard, { bottom }]} testID="swipe-kept">
      <View style={styles.keptActions}>
        <Text style={styles.keptTitle} numberOfLines={1} testID="kept-title">
          Kept {kept.file}
        </Text>
        <Pressable
          testID="view-diff"
          accessibilityRole="button"
          accessibilityLabel="View diff"
          style={styles.viewDiffButton}
          onPress={() => onViewDiff()}
        >
          <Icon name="view" size={20} color="#A7F3D0" />
        </Pressable>
        <Pressable
          testID="swipe-done"
          accessibilityRole="button"
          accessibilityLabel="Done"
          style={styles.doneButton}
          onPress={onDone}
        >
          <Icon name="keep" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
      {kept.tokenUsage && kept.tokenUsage.total > 0 ? (
        <Text style={styles.keptTokens} numberOfLines={1} testID="kept-token-usage">
          {kept.tokenUsage.fromTheme} of {kept.tokenUsage.total} values from your theme
        </Text>
      ) : null}
      {kept.pullRequest ? (
        <Text
          style={kept.pullRequest.ok ? styles.keptTokens : styles.keptPullRequestError}
          numberOfLines={2}
          testID="kept-pull-request"
        >
          {kept.pullRequest.ok ? `Added to pull request #${kept.pullRequest.number}` : kept.pullRequest.error}
        </Text>
      ) : null}
    </View>
  );
}

type DiffSheetProps = {
  kept: KeptVersion;
  onClose: () => void;
};

export function DiffSheet({ kept, onClose }: DiffSheetProps) {
  const modal = useModalSheet(true);
  return (
    <View style={styles.diffSheet} testID="swipe-diff" {...modal}>
      <View style={styles.diffHeader}>
        <Text style={styles.diffTitle} numberOfLines={1}>
          Diff · {kept.file}
        </Text>
        <Pressable
          testID="diff-close"
          accessibilityRole="button"
          accessibilityLabel="Close diff"
          style={styles.doneButton}
          onPress={() => onClose()}
        >
          <Icon name="close" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
      <ScrollView style={styles.diffScroll} contentContainerStyle={styles.diffContent}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Text testID="swipe-diff-text" style={styles.diffText}>
            {kept.diff || '(no diff: file matches HEAD)'}
          </Text>
        </ScrollView>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  keptCard: {
    position: 'absolute',
    left: 10,
    right: 10,
    zIndex: 30,
    padding: 8,
    paddingLeft: 14,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: 4,
  },
  keptTokens: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '600',
  },
  keptPullRequestError: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
  },
  keptTitle: {
    flex: 1,
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
  keptActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  viewDiffButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  doneButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#FF5A1F',
  },
  diffSheet: {
    position: 'absolute',
    top: 150,
    left: 12,
    right: 12,
    bottom: 20,
    zIndex: 40,
    borderRadius: 16,
    backgroundColor: '#0B1220',
    padding: 12,
    gap: 10,
  },
  diffHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  diffTitle: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  diffScroll: {
    flex: 1,
  },
  diffContent: {
    paddingBottom: 12,
  },
  diffText: {
    color: '#D1D5DB',
    fontSize: 11,
    fontFamily: monoFont(),
  },
});
