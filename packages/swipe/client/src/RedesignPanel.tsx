import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { resetComponent } from './registry';
import { streamRedesign, type VersionPayload } from './redesignClient';
import type { SwipeMeta } from './types';

type RedesignPanelProps = {
  meta: SwipeMeta;
  serverUrl: string;
  applyVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<boolean>;
};

type Status = 'idle' | 'running' | 'done' | 'error';

export function RedesignPanel({ meta, serverUrl, applyVersion }: RedesignPanelProps) {
  const [complaint, setComplaint] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [ready, setReady] = useState(0);
  const [dropped, setDropped] = useState(0);
  const [firstReadyMs, setFirstReadyMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(async () => {
    const trimmed = complaint.trim();
    if (!trimmed || status === 'running') return;
    const startedAt = Date.now();
    setStatus('running');
    setReady(0);
    setDropped(0);
    setFirstReadyMs(null);
    setError(null);
    let applied = 0;
    let localDropped = 0;
    try {
      for await (const event of streamRedesign({
        serverUrl,
        componentId: meta.id,
        relativeFile: meta.relativeFile,
        name: meta.name,
        signature: meta.signature,
        allowedImports: meta.imports.map((entry) => entry.source),
        complaint: trimmed,
      })) {
        if (event.type === 'version') {
          const ok = await applyVersion(meta, event.version);
          if (ok) {
            applied += 1;
            setReady(applied);
            setFirstReadyMs((previous) => {
              if (previous !== null) return previous;
              const elapsed = Date.now() - startedAt;
              console.log(`[swipe] first version ready in ${elapsed}ms`);
              return elapsed;
            });
          } else {
            localDropped += 1;
          }
          setDropped(event.dropped + localDropped);
        } else {
          setStatus('done');
        }
      }
    } catch (caught) {
      setStatus('error');
      setError((caught as Error).message);
    }
  }, [applyVersion, complaint, meta, serverUrl, status]);

  const restore = useCallback(() => {
    resetComponent(meta.id);
    setReady(0);
    setDropped(0);
    setFirstReadyMs(null);
    setStatus('idle');
  }, [meta.id]);

  const busy = status === 'running';

  return (
    <View style={styles.panel} testID="redesign-panel">
      <View style={styles.headerRow}>
        <Text style={styles.title} numberOfLines={1}>
          {meta.name}
        </Text>
        {ready > 0 ? (
          <Text testID="redesign-counter" style={styles.counter}>
            {ready} ready{dropped > 0 ? ` · ${dropped} dropped` : ''}
          </Text>
        ) : null}
      </View>

      <View style={styles.inputRow}>
        <TextInput
          testID="redesign-input"
          style={styles.input}
          value={complaint}
          onChangeText={setComplaint}
          placeholder="What's wrong with it?"
          placeholderTextColor="#9CA3AF"
          editable={!busy}
          returnKeyType="send"
          onSubmitEditing={() => {
            void send();
          }}
        />
        <Pressable
          testID="redesign-send"
          accessibilityLabel="Send complaint"
          style={[styles.sendButton, (busy || !complaintReady(complaint)) && styles.sendDisabled]}
          disabled={busy || !complaint.trim()}
          onPress={() => {
            void send();
          }}
        >
          {busy ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.sendText}>Send</Text>
          )}
        </Pressable>
      </View>

      {busy ? (
        <Text testID="redesign-status" style={styles.status}>
          Asking for four redesigns… {ready > 0 ? `${ready} ready so far` : 'waiting for the first'}
        </Text>
      ) : null}
      {status === 'done' ? (
        <Text testID="redesign-status" style={styles.status}>
          {ready > 0 ? `${ready} version${ready === 1 ? '' : 's'} ready` : 'No usable versions came back'}
          {firstReadyMs !== null ? ` · first in ${(firstReadyMs / 1000).toFixed(1)}s` : ''}
        </Text>
      ) : null}
      {status === 'error' ? (
        <Text testID="redesign-status" style={styles.error}>
          {error}
        </Text>
      ) : null}

      {ready > 0 && !busy ? (
        <Pressable testID="redesign-restore" style={styles.restore} onPress={restore}>
          <Text style={styles.restoreText}>Restore original</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function complaintReady(complaint: string): boolean {
  return complaint.trim().length > 0;
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    top: 52,
    left: 12,
    right: 12,
    zIndex: 30,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(17, 24, 39, 0.96)',
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  counter: {
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    fontSize: 14,
    color: '#111827',
  },
  sendButton: {
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#FF5A1F',
  },
  sendDisabled: {
    opacity: 0.5,
  },
  sendText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  status: {
    color: '#D1D5DB',
    fontSize: 12,
  },
  error: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  restore: {
    alignSelf: 'flex-start',
  },
  restoreText: {
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});
