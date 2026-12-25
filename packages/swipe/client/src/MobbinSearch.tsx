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
import { createLoadOrder } from './loadOrder';
import type { MobbinPlatform, MobbinSearchScreen } from './mobbinClient';
import { panelStyles } from './redesignPanelStyles';
import { isAccessibilityText } from './textScale';
import { useFontScale } from './useFontScale';

type MobbinSearchProps = {
  onSearch: (query: string, platform: MobbinPlatform) => Promise<MobbinSearchScreen[]>;
  onChoose: (screen: MobbinSearchScreen) => Promise<void>;
};

const PLATFORMS: Array<{ value: MobbinPlatform; label: string }> = [
  { value: 'ios', label: 'iOS' },
  { value: 'web', label: 'Web' },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function MobbinSearch({ onSearch, onChoose }: MobbinSearchProps) {
  const wrapped = isAccessibilityText(useFontScale());
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState<MobbinPlatform>('ios');
  const [results, setResults] = useState<MobbinSearchScreen[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [choosingId, setChoosingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  useSearchAnnouncements(results, error, 'No Mobbin screens matched that search.');
  const [loads] = useState(createLoadOrder);

  const trimmed = query.trim();
  const searchDisabled = trimmed.length === 0 || loading;

  const runSearch = async (target: MobbinPlatform) => {
    // Finishing a turn at once hides the answers to every search started before it.
    loads.start()();
    const mayShow = loads.start();
    busyRef.current = true;
    setLoading(true);
    setError(null);
    // Results from the last search must not stay pickable once a new one starts or fails.
    setResults(null);
    try {
      const found = await onSearch(trimmed, target);
      if (mayShow()) setResults(found);
    } catch (caught) {
      if (mayShow()) setError(messageOf(caught));
    } finally {
      if (mayShow()) {
        busyRef.current = false;
        setLoading(false);
      }
    }
  };

  const search = async () => {
    if (!trimmed || busyRef.current) return;
    await runSearch(platform);
  };

  const switchPlatform = (next: MobbinPlatform) => {
    if (next === platform || choosingId !== null) return;
    setPlatform(next);
    const searched = loading || results !== null || error !== null;
    if (searched && trimmed) void runSearch(next);
    else {
      setResults(null);
      setError(null);
    }
  };

  const choose = async (screen: MobbinSearchScreen) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setChoosingId(screen.id);
    setError(null);
    try {
      await onChoose(screen);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      busyRef.current = false;
      setLoading(false);
      setChoosingId(null);
    }
  };

  return (
    <View style={styles.block} testID="mobbin-search-panel">
      <View style={[styles.platformSwitch, wrapped && panelStyles.wrappedRow]}>
        {PLATFORMS.map(({ value, label }) => {
          const selected = platform === value;
          return (
            <Pressable
              key={value}
              testID={`mobbin-platform-${value}`}
              accessibilityRole="button"
              accessibilityLabel={`${label} screens`}
              accessibilityState={{ selected }}
              hitSlop={{ top: 5, bottom: 5 }}
              style={[styles.platformButton, wrapped && panelStyles.wrappedButton, selected && styles.platformActive]}
              disabled={choosingId !== null}
              onPress={() => switchPlatform(value)}
            >
              <Text style={styles.platformText}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.searchBox}>
        <TextInput
          testID="mobbin-query"
          accessibilityLabel="Mobbin search words"
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search Mobbin screens…"
          placeholderTextColor="#6B7280"
          autoCapitalize="none"
          returnKeyType="search"
          editable={!loading}
          onSubmitEditing={() => void search()}
        />
        <Pressable
          testID="mobbin-search"
          accessibilityRole="button"
          accessibilityLabel="Search Mobbin"
          accessibilityState={{ busy: loading }}
          style={[styles.searchButton, searchDisabled && styles.disabled]}
          disabled={searchDisabled}
          onPress={() => void search()}
        >
          {loading && choosingId === null ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Icon name="sparkles" size={20} color="#FFFFFF" />
          )}
        </Pressable>
      </View>
      {error ? (
        <Text testID="mobbin-error" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {results && results.length === 0 && !error ? (
        <Text style={styles.hint}>No Mobbin screens matched that search.</Text>
      ) : null}
      {results && results.length > 0 ? (
        <ScrollView
          nestedScrollEnabled
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          keyboardShouldPersistTaps="handled"
          testID="mobbin-results"
        >
          {results.map((screen, index) => (
            <Pressable
              key={screen.id}
              testID={`mobbin-result-${screen.id}`}
              accessibilityRole="button"
              accessibilityLabel={`Use ${screen.appName}${screen.title ? ` ${screen.title}` : ''} as reference, ${index + 1} of ${results.length}`}
              style={[styles.resultRow, loading && choosingId !== screen.id && styles.disabled]}
              disabled={loading}
              onPress={() => void choose(screen)}
            >
              {screen.previewUri ? (
                <Image source={{ uri: screen.previewUri }} style={styles.preview} resizeMode="cover" />
              ) : (
                <View style={[styles.preview, styles.previewEmpty]} />
              )}
              <View style={styles.resultText}>
                <Text style={styles.appName} numberOfLines={1}>
                  {screen.appName}
                </Text>
                {screen.title ? (
                  <Text style={styles.title} numberOfLines={1}>
                    {screen.title}
                  </Text>
                ) : null}
                <Text style={styles.url} numberOfLines={1}>
                  {screen.mobbinUrl}
                </Text>
              </View>
              {choosingId === screen.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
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
  platformSwitch: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 12,
    backgroundColor: '#1F2937',
    gap: 3,
  },
  platformButton: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  platformActive: {
    backgroundColor: '#FF5A1F',
  },
  platformText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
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
  appName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  title: {
    color: '#D1D5DB',
    fontSize: 12,
  },
  url: {
    color: '#9CA3AF',
    fontSize: 11,
  },
});
