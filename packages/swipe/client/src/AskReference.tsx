import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { IMAGE_FOCUS_OPTIONS, type ImageFocus } from './imageFocus';
import { OpacitySlider } from './OpacitySlider';
import { inspirationLabel, type ImageMode, type ReferenceImage } from './referenceImage';
import { panelStyles } from './redesignPanelStyles';
import { isAccessibilityText, linesAtScale, scaledSize } from './textScale';
import { useFontScale } from './useFontScale';

const SWITCH_SLOP = { top: 5, bottom: 5 };
const PERCENT_WIDTH = 36;

type ImageModeSwitchProps = {
  mode: ImageMode;
  onChange: (mode: ImageMode) => void;
};

export function ImageModeSwitch({ mode, onChange }: ImageModeSwitchProps) {
  const wrapped = isAccessibilityText(useFontScale());
  return (
    <View style={[styles.imageSwitch, wrapped && panelStyles.wrappedRow]} testID="image-mode-switch">
      <Pressable
        testID="image-mode-reference"
        accessibilityRole="button"
        accessibilityLabel="Use as reference"
        accessibilityState={{ selected: mode === 'reference' }}
        hitSlop={SWITCH_SLOP}
        style={[styles.imageSwitchButton, wrapped && panelStyles.wrappedButton, mode === 'reference' && styles.imageSwitchActive]}
        onPress={() => onChange('reference')}
      >
        <Text style={styles.imageSwitchText}>Reference</Text>
      </Pressable>
      <Pressable
        testID="image-mode-add"
        accessibilityRole="button"
        accessibilityLabel="Add to component"
        accessibilityState={{ selected: mode === 'add' }}
        hitSlop={SWITCH_SLOP}
        style={[styles.imageSwitchButton, wrapped && panelStyles.wrappedButton, mode === 'add' && styles.imageSwitchActive]}
        onPress={() => onChange('add')}
      >
        <Text style={styles.imageSwitchText}>Add</Text>
      </Pressable>
    </View>
  );
}

type AttachedPreviewProps = {
  image: ReferenceImage;
  focusNeeded: boolean;
  imageFocus: ImageFocus | null;
  onFocusChange: (focus: ImageFocus) => void;
  matchDisabled: boolean;
  onMatch: () => void;
  overlayVisible: boolean;
  onToggleOverlay: () => void;
  overlayOpacity: number;
  onOpacityChange: (opacity: number) => void;
  onRemove: () => void;
};

// The attached reference image: a focus question when its shape does not match
// the component, otherwise the overlay controls.
export function AttachedPreview({
  image,
  focusNeeded,
  imageFocus,
  onFocusChange,
  matchDisabled,
  onMatch,
  overlayVisible,
  onToggleOverlay,
  overlayOpacity,
  onOpacityChange,
  onRemove,
}: AttachedPreviewProps) {
  const fontScale = useFontScale();
  const wrapped = isAccessibilityText(fontScale);
  const attribution = inspirationLabel(image);
  return (
    <View style={styles.attachedBlock} testID="attached-preview">
      {attribution ? (
        <Text testID="inspiration-attribution" style={panelStyles.modeHint}>
          {attribution}
        </Text>
      ) : null}
      {focusNeeded ? (
        <View style={styles.focusBlock} testID="image-focus">
          <View style={panelStyles.row}>
            <Text style={styles.focusQuestion} numberOfLines={linesAtScale(1, fontScale)}>
              Take what from this image?
            </Text>
            <Pressable
              testID="remove-image"
              accessibilityRole="button"
              accessibilityLabel="Remove image"
              style={panelStyles.iconButton}
              onPress={onRemove}
            >
              <Icon name="close" size={16} color="#FFFFFF" />
            </Pressable>
          </View>
          <View style={styles.focusRow}>
            {IMAGE_FOCUS_OPTIONS.map((option) => {
              const selected = imageFocus === option;
              return (
                <Pressable
                  key={option}
                  testID={`focus-${option.toLowerCase()}`}
                  accessibilityRole="button"
                  accessibilityLabel={option}
                  accessibilityState={{ selected }}
                  style={[styles.focusChip, selected && styles.focusChipActive]}
                  onPress={() => onFocusChange(option)}
                >
                  <Text style={[styles.focusChipText, selected && styles.focusChipTextActive]}>
                    {option}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              testID="match-this"
              accessibilityRole="button"
              accessibilityLabel="Match this"
              style={[styles.matchButton, matchDisabled && panelStyles.sendDisabled]}
              disabled={matchDisabled}
              onPress={onMatch}
            >
              <Text style={styles.matchText}>Match this</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={[styles.overlayControls, wrapped && panelStyles.wrappedRow]}>
          <Pressable
            testID="overlay-toggle"
            accessibilityRole="button"
            accessibilityLabel={overlayVisible ? 'Hide overlay' : 'Show overlay'}
            style={styles.overlayToggle}
            onPress={onToggleOverlay}
          >
            <Icon name={overlayVisible ? 'close' : 'photo'} size={16} color="#FDE68A" />
          </Pressable>
          <View style={[styles.overlaySlider, wrapped && styles.overlaySliderWrapped]}>
            <OpacitySlider value={overlayOpacity} onChange={onOpacityChange} />
          </View>
          <Text testID="overlay-opacity" style={[styles.overlayPercent, { width: scaledSize(PERCENT_WIDTH, fontScale) }]}>
            {Math.round(overlayOpacity * 100)}%
          </Text>
          <Pressable
            testID="match-this"
            accessibilityRole="button"
            accessibilityLabel="Match this"
            style={styles.matchButton}
            onPress={onMatch}
          >
            <Text style={styles.matchText}>Match this</Text>
          </Pressable>
          <Pressable
            testID="remove-image"
            accessibilityRole="button"
            accessibilityLabel="Remove image"
            style={panelStyles.iconButton}
            onPress={onRemove}
          >
            <Icon name="close" size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      )}
    </View>
  );
}

type OpenUiChipProps = {
  label: string;
  onRemove: () => void;
};

export function OpenUiChip({ label, onRemove }: OpenUiChipProps) {
  return (
    <View style={styles.attachedRow} testID="openui-chip">
      <Icon name="openui" size={16} color="#D1D5DB" />
      <Text style={styles.attachedText} numberOfLines={1}>
        {label}
      </Text>
      <Pressable
        testID="openui-remove"
        accessibilityRole="button"
        accessibilityLabel="Remove Open UI reference"
        style={styles.attachedRemove}
        onPress={onRemove}
      >
        <Icon name="close" size={16} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  imageSwitch: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 12,
    backgroundColor: '#1F2937',
    gap: 3,
  },
  imageSwitchButton: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  imageSwitchActive: {
    backgroundColor: '#FF5A1F',
  },
  imageSwitchText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  attachedBlock: {
    gap: 4,
  },
  attachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  attachedText: {
    flex: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  attachedRemove: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  focusBlock: {
    gap: 6,
  },
  focusQuestion: {
    flex: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  focusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  focusChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#1F2937',
  },
  focusChipActive: {
    backgroundColor: '#FF5A1F',
  },
  focusChipText: {
    color: '#D1D5DB',
    fontSize: 12,
    fontWeight: '700',
  },
  focusChipTextActive: {
    color: '#FFFFFF',
  },
  overlayControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overlayToggle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  overlaySlider: {
    flex: 1,
    flexDirection: 'row',
  },
  overlaySliderWrapped: {
    minWidth: 120,
  },
  overlayPercent: {
    color: '#D1D5DB',
    fontSize: 12,
    textAlign: 'right',
  },
  matchButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#FF5A1F',
  },
  matchText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
