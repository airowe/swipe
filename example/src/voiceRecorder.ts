import { useMemo } from 'react';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import type { VoiceClip, VoiceRecorder } from 'expo-swipe';

const VOICE_RECORDING_OPTIONS: RecordingOptions = {
  extension: '.wav',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 256000,
  isMeteringEnabled: false,
  android: { extension: '.wav', outputFormat: 'default', audioEncoder: 'default' },
  ios: {
    outputFormat: IOSOutputFormat.LINEARPCM,
    audioQuality: AudioQuality.HIGH,
    linearPCMBitDepth: 16,
    linearPCMIsFloat: false,
    linearPCMIsBigEndian: false,
  },
  web: {},
};

export function useVoiceRecorder(): VoiceRecorder {
  const recorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  return useMemo(
    () => ({
      start: async () => {
        const permission = await requestRecordingPermissionsAsync();
        if (!permission.granted) return false;
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        recorder.record();
        return true;
      },
      stop: async (): Promise<VoiceClip | null> => {
        await recorder.stop();
        const uri = recorder.uri;
        await setAudioModeAsync({ allowsRecording: false });
        if (!uri) return null;
        const buffer = await new File(uri).arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.length === 0) return null;
        return { bytes, mimeType: 'audio/wav' };
      },
    }),
    [recorder],
  );
}
