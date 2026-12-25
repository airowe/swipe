import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSearchAnnouncements } from './announce';
import { Icon } from './Icon';
import type { OpenUiSearchEntry, OpenUiSearchInput } from './openUiClient';
import { openUiMoreHint, openUiSearchInput, openUiTagsText } from './openUiPanel';

type OpenUiSearchProps = {
  onSearch: (input: OpenUiSearchInput) => Promise<OpenUiSearchEntry[]>;
  onChoose: (entry: OpenUiSearchEntry) => void;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function OpenUiSearch({ onSearch, onChoose }: OpenUiSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<OpenUiSearchEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  useSearchAnnouncements(results, error, 'No Open UI snippets matched that search.');
  const moreHint = results ? openUiMoreHint(results.length) : null;

  const search = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    // Results from the last search must not stay pickable once a new one starts or fails.
    setResults(null);
    try {
      setResults(await onSearch(openUiSearchInput(query)));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  };

  return (
    <View style={styles.block} testID="openui-search-panel">
      <View style={styles.searchBox}>
        <TextInput
          testID="openui-query"
          accessibilityLabel="Open UI search words"
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search Open UI snippets…"
          placeholderTextColor="#9CA3AF"
          autoCapitalize="none"
          returnKeyType="search"
          editable={!loading}
          onSubmitEditing={() => void search()}
        />
        <Pressable
          testID="openui-search"
          accessibilityRole="button"
          accessibilityLabel="Search Open UI"
          accessibilityState={{ busy: loading }}
          style={[styles.searchButton, loading && styles.disabled]}
          disabled={loading}
          onPress={() => void search()}
        >
          {loading ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="sparkles" size={20} color="#FFFFFF" />}
        </Pressable>
      </View>
      {error ? (
        <Text testID="openui-error" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {results && results.length === 0 && !error ? (
        <Text style={styles.hint}>No Open UI snippets matched that search.</Text>
      ) : null}
      {results && results.length > 0 ? (
        <ScrollView
          nestedScrollEnabled
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          keyboardShouldPersistTaps="handled"
          testID="openui-results"
        >
          {results.map((entry) => {
            const tags = openUiTagsText(entry.tags);
            return (
              <Pressable
                key={entry.id}
                testID={`openui-result-${entry.id}`}
                accessibilityRole="button"
                accessibilityLabel={`Use ${entry.title} from ${entry.app} as a reference`}
                style={styles.resultRow}
                onPress={() => onChoose(entry)}
              >
                {entry.previewUri ? (
                  <Image source={{ uri: entry.previewUri }} style={styles.preview} resizeMode="cover" />
                ) : (
                  <View style={[styles.preview, styles.previewEmpty]} />
                )}
                <View style={styles.resultText}>
                  <Text style={styles.entryTitle} numberOfLines={1}>
                    {entry.title}
                  </Text>
                  <Text style={styles.app} numberOfLines={1}>
                    {entry.app}
                  </Text>
                  {tags ? (
                    <Text style={styles.tags} numberOfLines={1}>
                      {tags}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {moreHint ? (
        <Text testID="openui-more-hint" style={styles.hint}>
          {moreHint}
        </Text>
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    padding: 6,
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  preview: {
    width: 40,
    height: 56,
    borderRadius: 6,
    backgroundColor: '#374151',
  },
  previewEmpty: {
    borderWidth: 1,
    borderColor: '#4B5563',
  },
  resultText: {
    flex: 1,
    gap: 1,
  },
  entryTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  app: {
    color: '#D1D5DB',
    fontSize: 12,
  },
  tags: {
    color: '#9CA3AF',
    fontSize: 11,
  },
});
