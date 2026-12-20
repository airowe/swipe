import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  base64Bytes,
  fitWithin,
  MAX_REFERENCE_IMAGE_BYTES,
  type ReferenceImage,
} from 'expo-swipe';

const QUALITY_STEPS = [0.7, 0.55, 0.4, 0.3];

export async function pickReferenceImage(source: 'library' | 'camera'): Promise<ReferenceImage | null> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return null;
  } else {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return null;
  }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  const target = fitWithin(asset.width, asset.height);
  const context = ImageManipulator.manipulate(asset.uri, {
    maxWidth: target.width,
    maxHeight: target.height,
  });
  context.resize(target);
  const rendered = await context.renderAsync();
  for (const compress of QUALITY_STEPS) {
    const saved = await rendered.saveAsync({ base64: true, compress, format: SaveFormat.JPEG });
    const base64 = saved.base64 ?? '';
    if (base64 && base64Bytes(base64) <= MAX_REFERENCE_IMAGE_BYTES) {
      return {
        base64,
        mimeType: 'image/jpeg',
        width: saved.width,
        height: saved.height,
      };
    }
  }
  return null;
}
