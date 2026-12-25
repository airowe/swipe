import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSearchAnnouncements } from './announce';
import { Icon } from './Icon';
import { reusablesSearchInput } from './openUiPanel';
import { panelStyles } from './redesignPanelStyles';
import type { ReusablesKind, ReusablesSearchEntry, ReusablesSearchInput } from './reusablesClient';
import { isAccessibilityText } from './textScale';
import { useFontScale } from './useFontScale';

type ReusablesSearchProps = {
  onSearch: (input: ReusablesSearchInput) => Promise<ReusablesSearchEntry[]>;
  onChoose: (entry: ReusablesSearchEntry) => void;
};

type KindFilter = { testID: string; label: string; kind: ReusablesKind | null };

const KIND_FILTERS: readonly KindFilter[] = [
  { testID: 'reusables-kind-all', label: 'All', kind: null },
  { testID: 'reusables-kind-component', label: 'Components', kind: 'component' },
  { testID: 'reusables-kind-block', label: 'Blocks', kind: 'block' },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ReusablesSearch({ onSearch, onChoose }: ReusablesSearchProps) {
  const wrapped = isAccessibilityText(useFontScale());
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ReusablesKind | null>(null);
  const [results, setResults] = useState<ReusablesSearchEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  useSearchAnnouncements(results, error, 'No Reusables matched that search.');

  const search = async (searchKind: ReusablesKind | null = kind) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    // Results from the last search must not stay pickable once a new one starts or fails.
    setResults(null);
    try {
      setResults(await onSearch(reusablesSearchInput(query, searchKind)));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  // Results on screen always match the selected filter, so a new filter searches again.
  const chooseKind = (next: ReusablesKind | null) => {
    if (busyRef.current || next === kind) return;
    setKind(next);
    if (results !== null) void search(next);
  };

  return (
    <View style={styles.block} testID="reusables-search-panel">
      <View style={styles.searchBox}>
        <TextInput
          testID="reusables-query"
          accessibilityLabel="React Native Reusables search words"
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search React Native Reusables…"
          placeholderTextColor="#6B7280"
          autoCapitalize="none"
          returnKeyType="search"
          editable={!loading}
          onSubmitEditing={() => void search()}
        />
        <Pressable
          testID="reusables-search"
          accessibilityRole="button"
          accessibilityLabel="Search React Native Reusables"
          accessibilityState={{ busy: loading }}
          style={[styles.searchButton, loading && styles.disabled]}
          disabled={loading}
          onPress={() => void search()}
        >
          {loading ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="sparkles" size={20} color="#FFFFFF" />}
        </Pressable>
      </View>
      <View style={[styles.kinds, wrapped && panelStyles.wrappedRow]}>
        {KIND_FILTERS.map((filter) => {
          const selected = filter.kind === kind;
          return (
            <Pressable
              key={filter.testID}
              testID={filter.testID}
              accessibilityRole="button"
              accessibilityLabel={`Show ${filter.label}`}
              accessibilityState={{ selected, disabled: loading }}
              hitSlop={{ top: 6, bottom: 6 }}
              style={[styles.kind, wrapped && panelStyles.wrappedButton, selected && styles.kindSelected, loading && styles.disabled]}
              disabled={loading}
              onPress={() => chooseKind(filter.kind)}
            >
              <Text style={styles.kindText}>{filter.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? (
        <Text testID="reusables-error" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {results && results.length === 0 && !error ? (
        <Text style={styles.hint}>No Reusables matched that search.</Text>
      ) : null}
      {results && results.length > 0 ? (
        <ScrollView
          nestedScrollEnabled
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          keyboardShouldPersistTaps="handled"
          testID="reusables-results"
        >
          {results.map((entry) => (
            <Pressable
              key={`${entry.kind}:${entry.name}`}
              testID={`reusables-result-${entry.name}`}
              accessibilityRole="button"
              accessibilityLabel={`Use ${entry.title} from React Native Reusables as a reference`}
              style={styles.resultRow}
              onPress={() => onChoose(entry)}
            >
              <View style={styles.titleRow}>
                <Text style={styles.entryTitle} numberOfLines={1}>
                  {entry.title}
                </Text>
                <Text style={styles.entryKind}>{entry.kind}</Text>
              </View>
              {entry.description ? (
                <Text style={styles.description} numberOfLines={2}>
                  {entry.description}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: 6,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 6,
    paddingRight: 2,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
  },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 14,
    color: '#111827',
  },
  searchButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: '#FF5A1F',
  },
  disabled: {
    opacity: 0.5,
  },
  kinds: {
    flexDirection: 'row',
    gap: 6,
  },
  kind: {
    flex: 1,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: '#1F2937',
  },
  kindSelected: {
    backgroundColor: '#FF5A1F',
  },
  kindText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  error: {
    flexShrink: 1,
    color: '#FCA5A5',
    fontSize: 12,
  },
  hint: {
    flexShrink: 1,
    color: '#9CA3AF',
    fontSize: 12,
  },
  results: {
    maxHeight: 220,
  },
  resultsContent: {
    gap: 6,
  },
  resultRow: {
    gap: 2,
    minHeight: 56,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  entryTitle: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  entryKind: {
    color: '#9CA3AF',
    fontSize: 11,
  },
  description: {
    color: '#D1D5DB',
    fontSize: 12,
  },
});
