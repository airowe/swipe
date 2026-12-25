import { StyleSheet } from 'react-native';

export const PANEL = '#111827';
export const PILL_INSET = 10;

// Styles shared by more than one part of the Redesign panel. Styles used by a
// single part live with that part.
export const panelStyles = StyleSheet.create({
  toolContent: {
    gap: 6,
    paddingHorizontal: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  // Buttons side by side at accessibility text sizes: each as wide as its label, on lines of their own if need be.
  wrappedRow: {
    flexWrap: 'wrap',
    rowGap: 12,
  },
  wrappedButton: {
    flex: 0,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: '30%',
    paddingHorizontal: 8,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  iconButtonActive: {
    backgroundColor: '#FF5A1F',
  },
  toolButtonActive: {
    backgroundColor: '#FF5A1F',
  },
  sendDisabled: {
    opacity: 0.5,
  },
  modeHint: {
    flexShrink: 1,
    color: '#9CA3AF',
    fontSize: 12,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  status: {
    flexShrink: 1,
    color: '#9CA3AF',
    fontSize: 12,
  },
  error: {
    flexShrink: 1,
    color: '#FCA5A5',
    fontSize: 12,
  },
  actionIcon: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  discardButton: {
    backgroundColor: '#374151',
  },
  keepButton: {
    backgroundColor: '#FF5A1F',
  },
});
