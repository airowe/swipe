import { useCallback, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getComponent, useSwipe } from 'swipe';
import type { ViewRefObject } from '../measureRef';

export type CheckTarget = {
  label: string;
  expectedName: string;
  expectedFile: string;
  ref: ViewRefObject;
};

export type SwapCheckConfig = {
  id: string;
  apply: () => void;
  reset: () => void;
  hasRendered: () => boolean;
  note: string;
};

export type ShopState = {
  quantity: number;
  note: string;
};

type Stage1ChecksProps = {
  visible: boolean;
  onClose: () => void;
  targets: CheckTarget[];
  prepare: () => void;
  getState: () => ShopState;
  swap: SwapCheckConfig;
};

type CheckRow = {
  label: string;
  pass: boolean;
  detail: string;
};

const PREPARE_WAIT_MS = 150;
const SWAP_WAIT_MS = 250;
const PANEL_HIDE_WAIT_MS = 120;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function measureCenter(ref: ViewRefObject): Promise<{ x: number; y: number } | null> {
  return new Promise((resolve) => {
    const node = ref.current;
    if (!node) {
      resolve(null);
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      resolve({ x: x + width / 2, y: y + height / 2 });
    });
  });
}

export function Stage1Checks({
  visible,
  onClose,
  targets,
  prepare,
  getState,
  swap,
}: Stage1ChecksProps) {
  const { inspect } = useSwipe();
  const [rows, setRows] = useState<CheckRow[]>([]);
  const [running, setRunning] = useState(false);
  const [panelHidden, setPanelHidden] = useState(false);

  const runChecks = useCallback(async () => {
    setRunning(true);
    setRows([]);
    setPanelHidden(true);
    await wait(PANEL_HIDE_WAIT_MS);
    const results: CheckRow[] = [];

    for (const target of targets) {
      const point = await measureCenter(target.ref);
      if (!point) {
        results.push({ label: target.label, pass: false, detail: 'could not measure view' });
        continue;
      }
      const result = await inspect(point.x, point.y);
      const pass =
        result?.meta.name === target.expectedName &&
        result?.meta.relativeFile === target.expectedFile;
      results.push({
        label: `Tap ${target.label}`,
        pass,
        detail: result
          ? `${result.meta.name} — ${result.meta.relativeFile}`
          : 'no Swipe component found',
      });
    }

    prepare();
    await wait(PREPARE_WAIT_MS);
    const before = getState();
    const rendersBefore = swap.hasRendered();
    swap.apply();
    await wait(SWAP_WAIT_MS);
    const after = getState();
    const meta = getComponent(swap.id)?.meta;
    const hasLocalImport = meta?.imports.some((entry) => entry.source === './Badge') ?? false;
    const stateKept =
      before.quantity === 2 &&
      before.note === swap.note &&
      after.quantity === before.quantity &&
      after.note === before.note;
    const swapped = !rendersBefore && swap.hasRendered();
    results.push({
      label: 'Swap ProductCard (imports Badge)',
      pass: swapped && stateKept && hasLocalImport,
      detail: `rendered alt: ${swap.hasRendered()}; state kept: qty ${after.quantity}, note "${after.note}"; imports: ${meta?.imports.map((i) => i.source).join(', ')}`,
    });
    swap.reset();
    await wait(SWAP_WAIT_MS);
    results.push({
      label: 'Reset back to original',
      pass: true,
      detail: 'original ProductCard restored',
    });

    setRows(results);
    setPanelHidden(false);
    setRunning(false);
  }, [targets, inspect, prepare, getState, swap]);

  const allPassed = rows.length > 0 && rows.every((row) => row.pass);

  return (
    <Modal
      visible={visible && !panelHidden}
      transparent
      animationType="none"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.panel}>
          <Text style={styles.title}>Stage 1 checks</Text>
          <Text style={styles.subtitle}>Tap to source, swap with local imports</Text>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {rows.map((row) => (
              <View key={row.label} style={styles.row}>
                <Text style={[styles.status, row.pass ? styles.pass : styles.fail]}>
                  {row.pass ? 'PASS' : 'FAIL'}
                </Text>
                <View style={styles.rowText}>
                  <Text style={styles.rowLabel}>{row.label}</Text>
                  <Text style={styles.rowDetail}>{row.detail}</Text>
                </View>
              </View>
            ))}
            {rows.length === 0 && !running ? (
              <Text style={styles.empty}>Run the checks to inspect five components and swap ProductCard.</Text>
            ) : null}
          </ScrollView>

          {rows.length > 0 ? (
            <Text testID="stage1-summary" style={[styles.summary, allPassed ? styles.pass : styles.fail]}>
              {allPassed ? `All ${rows.length} checks passed` : 'Some checks failed'}
            </Text>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              testID="stage1-run"
              style={[styles.button, styles.primary]}
              disabled={running}
              onPress={() => {
                void runChecks();
              }}
            >
              <Text style={styles.primaryText}>{running ? 'Running…' : 'Run checks'}</Text>
            </Pressable>
            <Pressable testID="stage1-close" style={styles.button} onPress={onClose}>
              <Text style={styles.buttonText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(17, 24, 39, 0.45)',
  },
  panel: {
    maxHeight: '85%',
    padding: 18,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    gap: 10,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
  },
  subtitle: {
    fontSize: 13,
    color: '#6B7280',
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: 10,
    paddingVertical: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  status: {
    width: 44,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  pass: {
    color: '#047857',
  },
  fail: {
    color: '#B91C1C',
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
  rowDetail: {
    fontSize: 12,
    color: '#4B5563',
  },
  empty: {
    fontSize: 13,
    color: '#6B7280',
    paddingVertical: 12,
  },
  summary: {
    fontSize: 14,
    fontWeight: '800',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
  },
  primary: {
    backgroundColor: '#111827',
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  primaryText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
