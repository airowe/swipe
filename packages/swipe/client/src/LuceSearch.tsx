import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSearchAnnouncements } from './announce';
import { Icon } from './Icon';
import type { LuceSearchEntry, LuceSearchInput } from './luceClient';
import { luceSearchInput } from './openUiPanel';

type LuceSearchProps = {
  onSearch: (input: LuceSearchInput) => Promise<LuceSearchEntry[]>;
  onChoose: (entry: LuceSearchEntry) => void;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function LuceSearch({ onSearch, onChoose }: LuceSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LuceSearchEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  useSearchAnnouncements(results, error, 'No Luce components matched that search.');

  const search = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    // Results from the last search must not stay pickable once a new one starts or fails.
    setResults(null);
    try {
      setResults(await onSearch(luceSearchInput(query)));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  return (
    <View style={styles.block} testID="luce-search-panel">
      <View style={styles.searchBox}>
        <TextInput
          testID="luce-query"
          accessibilityLabel="Luce search words"
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search Luce components…"
          placeholderTextColor="#6B7280"
          autoCapitalize="none"
          returnKeyType="search"
          editable={!loading}
          onSubmitEditing={() => void search()}
        />
        <Pressable
          testID="luce-search"
          accessibilityRole="button"
          accessibilityLabel="Search Luce"
          accessibilityState={{ busy: loading }}
          style={[styles.searchButton, loading && styles.disabled]}
          disabled={loading}
          onPress={() => void search()}
        >
          {loading ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="sparkles" size={20} color="#FFFFFF" />}
        </Pressable>
      </View>
      {error ? (
        <Text testID="luce-error" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {results && results.length === 0 && !error ? (
        <Text style={styles.hint}>No Luce components matched that search.</Text>
      ) : null}
      {results && results.length > 0 ? (
        <ScrollView
          nestedScrollEnabled
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          keyboardShouldPersistTaps="handled"
          testID="luce-results"
        >
          {results.map((entry) => (
            <Pressable
              key={entry.slug}
              testID={`luce-result-${entry.slug}`}
              accessibilityRole="button"
              accessibilityLabel={`Use ${entry.name} from Luce as a reference`}
              style={styles.resultRow}
              onPress={() => onChoose(entry)}
            >
              <View style={styles.titleRow}>
                <Text style={styles.entryTitle} numberOfLines={1}>
                  {entry.name}
                </Text>
                <Text style={styles.entryPackage} numberOfLines={1}>
                  {entry.packageName}
                </Text>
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
  entryPackage: {
    flexShrink: 1,
    color: '#9CA3AF',
    fontSize: 11,
  },
  description: {
    color: '#D1D5DB',
    fontSize: 12,
  },
});
