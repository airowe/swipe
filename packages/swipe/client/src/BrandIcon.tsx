import { Image } from 'react-native';
import { BRAND_ICON_URI } from './brandIconData';

type BrandIconProps = {
  size: number;
  dimmed?: boolean;
};

export function BrandIcon({ size, dimmed = false }: BrandIconProps) {
  return (
    <Image
      accessibilityIgnoresInvertColors
      source={{ uri: BRAND_ICON_URI }}
      style={{ width: size, height: size, borderRadius: size / 2, opacity: dimmed ? 0.55 : 1 }}
    />
  );
}
