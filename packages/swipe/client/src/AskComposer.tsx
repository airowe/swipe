import type { ComponentRef, RefObject } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Icon } from './Icon';
import type { InputMode } from './inputModes';
import type { MobbinPlatform, MobbinSearchScreen } from './mobbinClient';
import { MobbinSearch } from './MobbinSearch';
import type { OpenUiSearchEntry, OpenUiSearchInput } from './openUiClient';
import { OpenUiSearch } from './OpenUiSearch';
import { voiceHint } from './panelChrome';
import type { ReferenceImage } from './referenceImage';
import { visibleInputModes } from './redesignPanelLayout';
import { panelStyles } from './redesignPanelStyles';
import { linesAtScale } from './textScale';
import { useFontScale } from './useFontScale';

type RequestChipsProps = {
  suggestions: string[];
  onChoose: (chip: string) => void;
};

export function RequestChips({ suggestions, onChoose }: RequestChipsProps) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.suggestionScroll}
      contentContainerStyle={styles.suggestionRow}
      testID="request-chips"
      keyboardShouldPersistTaps="handled"
    >
      {suggestions.map((chip, index) => (
        <Pressable
          key={chip}
          testID={`request-chip-${index}`}
          accessibilityRole="button"
          accessibilityLabel={chip}
          hitSlop={{ top: 7, bottom: 7 }}
          style={styles.suggestionChip}
          onPress={() => onChoose(chip)}
        >
          <Text style={styles.suggestionText} numberOfLines={1}>
            {chip}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

type AskInputBoxProps = {
  inputRef: RefObject<ComponentRef<typeof TextInput> | null>;
  inputMode: InputMode;
  attached: ReferenceImage | null;
  complaint: string;
  onComplaintChange: (text: string) => void;
  linkInput: string;
  onLinkInputChange: (text: string) => void;
  addImageReady: boolean;
  inputLocked: boolean;
  sendDisabled: boolean;
  linkSendDisabled: boolean;
  busy: boolean;
  linking: boolean;
  onSubmit: () => void;
};

// The text field and send button. In Link mode it takes a URL to screenshot instead of a request.
export function AskInputBox({
  inputRef,
  inputMode,
  attached,
  complaint,
  onComplaintChange,
  linkInput,
  onLinkInputChange,
  addImageReady,
  inputLocked,
  sendDisabled,
  linkSendDisabled,
  busy,
  linking,
  onSubmit,
}: AskInputBoxProps) {
  const linkMode = inputMode === 'Link';
  const disabled = linkMode ? linkSendDisabled : sendDisabled;
  return (
    <View style={styles.inputBox}>
      {attached && (inputMode === 'Photo' || inputMode === 'Camera') ? (
        <Image source={{ uri: `data:${attached.mimeType};base64,${attached.base64}` }} style={styles.inputThumb} />
      ) : null}
      {linkMode && linkInput.trim() ? (
        <View style={styles.inputChip}>
          <Icon name="link" size={16} color="#111827" />
        </View>
      ) : null}
      <TextInput
        ref={inputRef}
        testID="redesign-input"
        accessibilityLabel={linkMode ? 'Link to screenshot' : 'Describe the change'}
        style={styles.input}
        value={linkMode ? linkInput : complaint}
        onChangeText={linkMode ? onLinkInputChange : onComplaintChange}
        placeholder={linkMode ? 'Paste a link…' : addImageReady ? 'Say where to put it…' : 'Describe the change…'}
        placeholderTextColor="#6B7280"
        autoCapitalize={linkMode ? 'none' : 'sentences'}
        autoCorrect={!linkMode}
        keyboardType={linkMode ? 'url' : 'default'}
        editable={!inputLocked && !(linkMode && linking)}
        returnKeyType="send"
        onSubmitEditing={() => onSubmit()}
      />
      <Pressable
        testID={linkMode ? 'link-send' : 'redesign-send'}
        accessibilityRole="button"
        accessibilityLabel={linkMode ? 'Send link' : 'Send message'}
        accessibilityState={{ busy: busy || linking }}
        style={[styles.sendButton, disabled && panelStyles.sendDisabled]}
        disabled={disabled}
        onPress={() => onSubmit()}
      >
        {busy || linking ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Icon name="send" size={20} color="#FFFFFF" />
        )}
      </Pressable>
    </View>
  );
}

type InputModeBarProps = {
  inputMode: InputMode;
  mobbinEnabled: boolean;
  attaching: boolean;
  onPick: (mode: InputMode) => void;
};

export function InputModeBar({ inputMode, mobbinEnabled, attaching, onPick }: InputModeBarProps) {
  return (
    <View style={styles.inputBar} testID="input-modes">
      {visibleInputModes(mobbinEnabled).map(({ mode, icon, label, testID }) => {
        const selected = inputMode === mode;
        return (
          <Pressable
            key={mode}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            style={[panelStyles.iconButton, styles.modeButton, selected && panelStyles.iconButtonActive]}
            disabled={attaching && (mode === 'Photo' || mode === 'Camera')}
            onPress={() => onPick(mode)}
          >
            <Icon name={icon} size={20} color="#FFFFFF" />
          </Pressable>
        );
      })}
    </View>
  );
}

type InputModeExtraProps = {
  inputMode: InputMode;
  voiceAvailable: boolean;
  recording: boolean;
  transcribing: boolean;
  onToggleVoice: () => void;
  mobbinEnabled: boolean;
  onSearchInspiration: (query: string, platform: MobbinPlatform) => Promise<MobbinSearchScreen[]>;
  onChooseInspiration: (screen: MobbinSearchScreen) => Promise<void>;
  onSearchOpenUi: (input: OpenUiSearchInput) => Promise<OpenUiSearchEntry[]>;
  onChooseOpenUi: (entry: OpenUiSearchEntry) => void;
};

// What sits under the input bar for the chosen mode: the record button, or a search sheet.
export function InputModeExtra({
  inputMode,
  voiceAvailable,
  recording,
  transcribing,
  onToggleVoice,
  mobbinEnabled,
  onSearchInspiration,
  onChooseInspiration,
  onSearchOpenUi,
  onChooseOpenUi,
}: InputModeExtraProps) {
  const fontScale = useFontScale();
  if (inputMode === 'Microphone') {
    const voiceText = voiceHint(voiceAvailable, recording);
    return (
      <View style={panelStyles.row}>
        {voiceAvailable ? (
          <Pressable
            testID="voice-button"
            accessibilityRole="button"
            accessibilityLabel={recording ? 'Stop recording' : 'Record voice'}
            accessibilityState={{ busy: transcribing }}
            style={[
              panelStyles.iconButton,
              recording && styles.recordActive,
              transcribing && panelStyles.sendDisabled,
            ]}
            disabled={transcribing}
            onPress={() => onToggleVoice()}
          >
            {transcribing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Icon name={recording ? 'close' : 'mic'} size={20} color="#FFFFFF" />
            )}
          </Pressable>
        ) : null}
        {voiceText ? (
          <Text style={panelStyles.modeHint} numberOfLines={linesAtScale(1, fontScale)}>
            {voiceText}
          </Text>
        ) : null}
      </View>
    );
  }
  if (inputMode === 'Inspiration' && mobbinEnabled) {
    return <MobbinSearch onSearch={onSearchInspiration} onChoose={onChooseInspiration} />;
  }
  if (inputMode === 'OpenUi') {
    return <OpenUiSearch onSearch={onSearchOpenUi} onChoose={onChooseOpenUi} />;
  }
  return null;
}

const styles = StyleSheet.create({
  suggestionScroll: {
    flexGrow: 0,
  },
  suggestionRow: {
    flexDirection: 'row',
    gap: 6,
    paddingRight: 6,
    paddingVertical: 7,
  },
  suggestionChip: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#1F2937',
  },
  suggestionText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '600',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 6,
    paddingRight: 2,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
  },
  inputThumb: {
    width: 30,
    height: 30,
    borderRadius: 8,
  },
  inputChip: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    backgroundColor: '#E5E7EB',
  },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 14,
    color: '#111827',
  },
  sendButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: '#FF5A1F',
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  // Seven inputs (with Mobbin) are wider than the row on 375-point phones, so they may shrink a little.
  modeButton: {
    flexShrink: 1,
  },
  recordActive: {
    backgroundColor: '#B91C1C',
  },
});
