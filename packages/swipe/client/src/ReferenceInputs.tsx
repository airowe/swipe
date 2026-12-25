import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAnnounce } from './announce';
import { Icon, type IconName } from './Icon';
import { fetchLinkScreenshot } from './linkClient';
import { createLoadOrder } from './loadOrder';
import { fetchMobbinImage, searchMobbin, type MobbinPlatform, type MobbinSearchScreen } from './mobbinClient';
import { MobbinSearch } from './MobbinSearch';
import {
  panelReferenceInputs,
  panelReferenceLabel,
  referenceLinkUrl,
  toggleReferenceSheet,
  visibleReferenceSheet,
  type PanelReference,
  type PanelReferenceInput,
  type PanelReferenceSheet,
} from './panelReference';
import { errorMessage } from './panelText';
import { fetchPoolStatus, fetchSwipeToken } from './redesignClient';
import type { ReferenceImage } from './referenceImage';

export type PickImage = (source: 'library' | 'camera') => Promise<ReferenceImage | null>;

type ReferenceInputsProps = {
  testIDPrefix: string;
  serverUrl: string;
  metroOrigin: string | null;
  pickImage?: PickImage;
  mobbinEnabled: boolean;
  reference: PanelReference | null;
  onReferenceChange: (reference: PanelReference | null) => void;
  sheet: PanelReferenceSheet | null;
  onSheetChange: (sheet: PanelReferenceSheet | null) => void;
};

const ROW_HEIGHT = 44;
const THUMB_SIZE = 28;

const INPUT_META: Record<PanelReferenceInput, { icon: IconName; a11y: string; testID: string }> = {
  Photo: { icon: 'photo', a11y: 'Attach a photo', testID: 'image' },
  Link: { icon: 'link', a11y: 'Attach a link screenshot', testID: 'url' },
  Inspiration: { icon: 'sparkles', a11y: 'Mobbin inspiration', testID: 'inspiration' },
};

// Mobbin is opt-in on the server (--mobbin), so panels without a health poll of
// their own ask once when they open.
export function useMobbinEnabled(serverUrl: string, metroOrigin: string | null): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        const status = await fetchPoolStatus(serverUrl, fetch, token ?? undefined);
        if (!cancelled) setEnabled(status.mobbin);
      } catch {
        if (!cancelled) setEnabled(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [metroOrigin, serverUrl]);
  return enabled;
}

export function ReferenceInputs({
  testIDPrefix,
  serverUrl,
  metroOrigin,
  pickImage,
  mobbinEnabled,
  reference,
  onReferenceChange,
  sheet,
  onSheetChange,
}: ReferenceInputsProps) {
  const [linkInput, setLinkInput] = useState('');
  const [busy, setBusy] = useState<'photo' | 'link' | null>(null);
  const [error, setError] = useState<string | null>(null);
  useAnnounce(error);
  const [imageLoads] = useState(createLoadOrder);
  const inputs = panelReferenceInputs({ photo: pickImage !== undefined, mobbin: mobbinEnabled });
  const openSheet = visibleReferenceSheet(sheet, inputs);
  const linkUrl = referenceLinkUrl(linkInput);
  const id = (suffix: string) => `${testIDPrefix}-${suffix}`;

  const pickPhoto = useCallback(async () => {
    if (!pickImage || busy) return;
    onSheetChange(null);
    setBusy('photo');
    setError(null);
    const mayShow = imageLoads.start();
    try {
      const image = await pickImage('library');
      if (image && mayShow()) onReferenceChange({ kind: 'photo', image });
    } catch (caught) {
      setError(errorMessage(caught, serverUrl));
    } finally {
      setBusy(null);
    }
  }, [busy, imageLoads, onReferenceChange, onSheetChange, pickImage, serverUrl]);

  const submitLink = useCallback(async () => {
    if (!linkUrl || busy) return;
    setBusy('link');
    setError(null);
    const mayShow = imageLoads.start();
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const image = await fetchLinkScreenshot(serverUrl, linkUrl, token ?? undefined);
      if (!mayShow()) return;
      onReferenceChange({ kind: 'link', image, url: linkUrl });
      setLinkInput('');
      onSheetChange(null);
    } catch (caught) {
      setError(errorMessage(caught, serverUrl));
    } finally {
      setBusy(null);
    }
  }, [busy, imageLoads, linkUrl, metroOrigin, onReferenceChange, onSheetChange, serverUrl]);

  const searchInspiration = useCallback(
    async (query: string, platform: MobbinPlatform): Promise<MobbinSearchScreen[]> => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        return await searchMobbin(serverUrl, { query, platform }, token ?? undefined);
      } catch (caught) {
        throw new Error(errorMessage(caught, serverUrl));
      }
    },
    [metroOrigin, serverUrl],
  );

  const chooseInspiration = useCallback(
    async (screen: MobbinSearchScreen) => {
      const mayShow = imageLoads.start();
      let image: ReferenceImage;
      try {
        const token = await fetchSwipeToken(metroOrigin);
        image = await fetchMobbinImage(serverUrl, screen.id, token ?? undefined);
      } catch (caught) {
        throw new Error(errorMessage(caught, serverUrl));
      }
      if (!mayShow()) return;
      setError(null);
      onReferenceChange({ kind: 'inspiration', image });
      onSheetChange(null);
    },
    [imageLoads, metroOrigin, onReferenceChange, onSheetChange, serverUrl],
  );

  const press = (input: PanelReferenceInput) => {
    if (input === 'Photo') {
      void pickPhoto();
      return;
    }
    setError(null);
    onSheetChange(toggleReferenceSheet(openSheet, input));
  };

  return (
    <>
      {reference ? (
        <View style={styles.chip} testID={id('image-chip')}>
          <Image
            source={{ uri: `data:${reference.image.mimeType};base64,${reference.image.base64}` }}
            style={styles.thumb}
          />
          <Text style={styles.chipText} numberOfLines={1}>
            {panelReferenceLabel(reference)}
          </Text>
          <Pressable
            testID={id('image-remove')}
            accessibilityRole="button"
            accessibilityLabel="Remove image"
            hitSlop={8}
            style={styles.removeButton}
            onPress={() => onReferenceChange(null)}
          >
            <Icon name="close" size={14} color="#D1D5DB" />
          </Pressable>
        </View>
      ) : null}
      <View style={styles.row}>
        {inputs.map((input) => {
          const meta = INPUT_META[input];
          const selected = input !== 'Photo' && openSheet === input;
          const loading = (input === 'Photo' && busy === 'photo') || (input === 'Link' && busy === 'link');
          return (
            <Pressable
              key={input}
              testID={id(meta.testID)}
              accessibilityRole="button"
              accessibilityLabel={meta.a11y}
              accessibilityState={{ selected, disabled: busy !== null, busy: loading }}
              style={[styles.button, selected && styles.selected, busy !== null && !loading && styles.disabled]}
              disabled={busy !== null}
              onPress={() => press(input)}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Icon name={meta.icon} size={18} color="#FFFFFF" />
              )}
            </Pressable>
          );
        })}
      </View>
      {openSheet === 'Link' ? (
        <View style={styles.row}>
          <TextInput
            testID={id('url-input')}
            accessibilityLabel="Link to screenshot"
            style={[styles.input, styles.linkInput]}
            value={linkInput}
            onChangeText={setLinkInput}
            placeholder="Paste a link…"
            placeholderTextColor="#9CA3AF"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            editable={busy === null}
            onSubmitEditing={() => {
              void submitLink();
            }}
          />
          <Pressable
            testID={id('url-send')}
            accessibilityRole="button"
            accessibilityLabel="Attach link screenshot"
            accessibilityState={{ disabled: !linkUrl || busy !== null, busy: busy === 'link' }}
            style={[styles.send, (!linkUrl || busy !== null) && styles.disabled]}
            disabled={!linkUrl || busy !== null}
            onPress={() => {
              void submitLink();
            }}
          >
            {busy === 'link' ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Icon name="send" size={18} color="#FFFFFF" />
            )}
          </Pressable>
        </View>
      ) : null}
      {openSheet === 'Inspiration' ? <MobbinSearch onSearch={searchInspiration} onChoose={chooseInspiration} /> : null}
      {error ? (
        <Text style={styles.error} testID={id('image-error')}>
          {error}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  button: {
    width: ROW_HEIGHT,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#374151',
  },
  selected: {
    backgroundColor: '#4B5563',
    borderWidth: 1,
    borderColor: '#FF5A1F',
  },
  disabled: {
    opacity: 0.5,
  },
  input: {
    minHeight: ROW_HEIGHT,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    fontSize: 14,
    color: '#111827',
  },
  linkInput: {
    flex: 1,
  },
  send: {
    width: ROW_HEIGHT,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#FF5A1F',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
    paddingLeft: 4,
    paddingRight: 12,
    borderRadius: 18,
    backgroundColor: '#1F2937',
  },
  removeButton: {
    width: 28,
    height: 28,
    marginRight: -7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: '#374151',
  },
  chipText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  error: {
    color: '#FCA5A5',
    fontSize: 12,
  },
});
