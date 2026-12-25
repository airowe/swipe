import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAnnounce } from './announce';
import { Icon } from './Icon';
import { noVersionsReason } from './noVersions';
import { readyStatusText } from './panelChrome';
import { showRetry, warmingText } from './panelText';
import type { PreviewState } from './previewState';
import type { PoolStatus } from './redesignClient';
import { panelStyles } from './redesignPanelStyles';
import { linesAtScale } from './textScale';
import { useFontScale } from './useFontScale';

export type StatusNotice = {
  kind: 'link' | 'voice' | 'image';
  text: string;
};

type AskStatusLinesProps = {
  pool: PoolStatus | null;
  preview: PreviewState;
  relativeFile: string;
  unreachable: string | null;
  notice: string | null;
  onRetry: () => void;
};

export function AskStatusLines({ pool, preview, relativeFile, unreachable, notice, onRetry }: AskStatusLinesProps) {
  const fontScale = useFontScale();
  const warming = pool !== null && !pool.ready;
  const busy = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const readyCount = preview.versions.length;
  const reason = noVersionsReason(preview);
  useAnnounce(warming ? 'The Swipe server is warming up' : null);
  useAnnounce(preview.error ? null : unreachable);
  useAnnounce(preview.status === 'idle' ? notice : null);
  return (
    <>
      {warming && pool ? (
        <View style={panelStyles.statusRow}>
          <ActivityIndicator size="small" color="#FDE68A" testID="redesign-warming-spinner" />
          <Text testID="redesign-warming" style={styles.warming}>
            {warmingText(pool.warm, pool.total)}
          </Text>
        </View>
      ) : null}
      {busy ? (
        <View style={panelStyles.statusRow}>
          <ActivityIndicator size="small" color="#A7F3D0" testID="redesign-loading" />
          <Text testID="redesign-status" style={panelStyles.status}>
            {preview.plan ? 'Planning and drawing four versions…' : 'Thinking…'}
          </Text>
        </View>
      ) : null}
      {preview.status === 'ready' ? (
        <Text testID="redesign-status" style={panelStyles.status} numberOfLines={linesAtScale(1, fontScale)}>
          {readyStatusText(readyCount, Boolean(preview.question))}
        </Text>
      ) : null}
      {reason ? (
        <Text testID="redesign-failure-reason" style={panelStyles.error}>
          {reason}
        </Text>
      ) : null}
      {keeping ? (
        <Text testID="redesign-status" style={panelStyles.status}>
          Writing {relativeFile}…
        </Text>
      ) : null}
      {preview.error ? (
        <Text testID="redesign-status" style={panelStyles.error}>
          {preview.error}
        </Text>
      ) : null}
      {unreachable && !preview.error ? (
        <Text testID="redesign-unreachable" style={panelStyles.error}>
          {unreachable}
        </Text>
      ) : null}
      {showRetry(preview) ? (
        <Pressable
          testID="redesign-retry"
          accessibilityRole="button"
          accessibilityLabel="Try again"
          style={styles.retry}
          onPress={onRetry}
        >
          <Icon name="undo" size={16} color="#FFFFFF" />
        </Pressable>
      ) : null}
      {notice && preview.status === 'idle' ? (
        <Text testID="redesign-status" style={panelStyles.status}>
          {notice}
        </Text>
      ) : null}
    </>
  );
}

export function AskStatusNotice({ notice }: { notice: StatusNotice | null }) {
  useAnnounce(notice?.text);
  if (!notice) return null;
  return (
    <Text testID={`${notice.kind}-status`} style={panelStyles.status}>
      {notice.text}
    </Text>
  );
}

const styles = StyleSheet.create({
  warming: {
    flexShrink: 1,
    color: '#FDE68A',
    fontSize: 12,
  },
  retry: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#374151',
  },
});
