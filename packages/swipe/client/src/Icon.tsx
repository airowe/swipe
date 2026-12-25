import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

export type IconName =
  | 'ask'
  | 'style'
  | 'scope'
  | 'more'
  | 'delete'
  | 'undo'
  | 'keep'
  | 'close'
  | 'keyboard'
  | 'mic'
  | 'photo'
  | 'camera'
  | 'link'
  | 'sparkles'
  | 'send'
  | 'fill'
  | 'text'
  | 'border'
  | 'radius'
  | 'shadow'
  | 'brightness'
  | 'swipe'
  | 'theme'
  | 'navigation'
  | 'chevron-down'
  | 'chevron-up'
  | 'grip'
  | 'view'
  | 'dock-top'
  | 'dock-bottom'
  | 'collapse'
  | 'hide'
  | 'openui'
  | 'reusables'
  | 'luce'
  | 'sliders'
  | 'placement-start'
  | 'placement-end';

type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
};

const PANEL_BG = '#111827';

function box(style: ViewStyle): ViewStyle {
  return { position: 'absolute', ...style };
}

function Glyph({ name, color }: { name: IconName; color: string }) {
  switch (name) {
    case 'ask':
      return (
        <>
          <View style={box({ left: 6, top: 6, width: 11, height: 11, borderRadius: 2, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
          <View style={box({ left: 16, top: 3, width: 4, height: 4, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
          <View style={box({ left: 3, top: 16, width: 4, height: 4, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'style':
      return (
        <>
          <View style={box({ left: 2.5, top: 2.5, width: 19, height: 19, borderRadius: 9.5, borderWidth: 2, borderColor: color })} />
          <View style={box({ left: 6.5, top: 7.5, width: 3.5, height: 3.5, borderRadius: 1.75, backgroundColor: '#FF5A1F' })} />
          <View style={box({ left: 13, top: 6.5, width: 3.5, height: 3.5, borderRadius: 1.75, backgroundColor: '#38BDF8' })} />
          <View style={box({ left: 7, top: 13.5, width: 3.5, height: 3.5, borderRadius: 1.75, backgroundColor: '#A78BFA' })} />
          <View style={box({ left: 14.5, top: 12.5, width: 4, height: 4, borderRadius: 2, backgroundColor: PANEL_BG })} />
        </>
      );
    case 'scope':
      return (
        <>
          <View style={box({ left: 5, top: 3, width: 14, height: 14, borderWidth: 2, borderColor: color, borderRadius: 3 })} />
          <View style={box({ left: 5, top: 8, width: 14, height: 14, borderWidth: 2, borderColor: color, borderRadius: 3, backgroundColor: PANEL_BG })} />
        </>
      );
    case 'more':
      return (
        <>
          <View style={box({ left: 3, top: 10, width: 4.5, height: 4.5, borderRadius: 2.25, backgroundColor: color })} />
          <View style={box({ left: 9.75, top: 10, width: 4.5, height: 4.5, borderRadius: 2.25, backgroundColor: color })} />
          <View style={box({ left: 16.5, top: 10, width: 4.5, height: 4.5, borderRadius: 2.25, backgroundColor: color })} />
        </>
      );
    case 'delete':
      return (
        <>
          <View style={box({ left: 8, top: 3, width: 8, height: 3.5, borderWidth: 2, borderBottomWidth: 0, borderColor: color, borderTopLeftRadius: 2, borderTopRightRadius: 2 })} />
          <View style={box({ left: 4, top: 6, width: 16, height: 2.2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 6, top: 9.5, width: 12, height: 11, borderWidth: 2, borderColor: color, borderTopWidth: 0, borderBottomLeftRadius: 2.5, borderBottomRightRadius: 2.5 })} />
          <View style={box({ left: 10, top: 12, width: 2, height: 6, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 13, top: 12, width: 2, height: 6, borderRadius: 1, backgroundColor: color })} />
        </>
      );
    case 'undo':
      return (
        <>
          <View style={box({ left: 5, top: 6, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: color, borderTopColor: 'transparent' })} />
          <View style={box({ left: 3.5, top: 4.5, width: 7, height: 7, borderLeftWidth: 2.2, borderTopWidth: 2.2, borderColor: color, transform: [{ rotate: '-45deg' }] })} />
        </>
      );
    case 'keep':
      return (
        <>
          <View style={box({ left: 4, top: 13, width: 7, height: 2.6, borderRadius: 1.3, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
          <View style={box({ left: 8.5, top: 10.5, width: 13, height: 2.6, borderRadius: 1.3, backgroundColor: color, transform: [{ rotate: '-45deg' }] })} />
        </>
      );
    case 'close':
      return (
        <>
          <View style={box({ left: 5, top: 10.75, width: 14, height: 2.5, borderRadius: 1.25, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
          <View style={box({ left: 5, top: 10.75, width: 14, height: 2.5, borderRadius: 1.25, backgroundColor: color, transform: [{ rotate: '-45deg' }] })} />
        </>
      );
    case 'keyboard':
      return (
        <>
          <View style={box({ left: 2, top: 5, width: 20, height: 14, borderWidth: 2, borderColor: color, borderRadius: 3 })} />
          <View style={box({ left: 5.5, top: 8.5, width: 2.5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
          <View style={box({ left: 9.5, top: 8.5, width: 2.5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
          <View style={box({ left: 13.5, top: 8.5, width: 2.5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
          <View style={box({ left: 17, top: 8.5, width: 1.5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
          <View style={box({ left: 5.5, top: 12.5, width: 2.5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
          <View style={box({ left: 9.5, top: 12.5, width: 5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
          <View style={box({ left: 16, top: 12.5, width: 2.5, height: 2.5, borderRadius: 0.6, backgroundColor: color })} />
        </>
      );
    case 'mic':
      return (
        <>
          <View style={box({ left: 8.5, top: 2, width: 7, height: 12, borderRadius: 3.5, borderWidth: 2, borderColor: color })} />
          <View style={box({ left: 5.5, top: 7, width: 13, height: 10, borderLeftWidth: 2, borderRightWidth: 2, borderBottomWidth: 2, borderColor: color, borderBottomLeftRadius: 6.5, borderBottomRightRadius: 6.5 })} />
          <View style={box({ left: 11, top: 17, width: 2, height: 4, backgroundColor: color })} />
          <View style={box({ left: 7, top: 20.5, width: 10, height: 2, borderRadius: 1, backgroundColor: color })} />
        </>
      );
    case 'photo':
      return (
        <>
          <View style={box({ left: 2.5, top: 4.5, width: 19, height: 15, borderWidth: 2, borderColor: color, borderRadius: 2.5 })} />
          <View style={box({ left: 6, top: 8, width: 4, height: 4, borderRadius: 2, backgroundColor: color })} />
          <View style={box({ left: 9, top: 13, width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderBottomWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: color, transform: [{ rotate: '180deg' }] })} />
        </>
      );
    case 'camera':
      return (
        <>
          <View style={box({ left: 8, top: 4, width: 8, height: 4, borderWidth: 2, borderBottomWidth: 0, borderColor: color, borderTopLeftRadius: 2, borderTopRightRadius: 2 })} />
          <View style={box({ left: 2.5, top: 7, width: 19, height: 13, borderWidth: 2, borderColor: color, borderRadius: 3 })} />
          <View style={box({ left: 9, top: 10, width: 6, height: 6, borderRadius: 3, borderWidth: 2, borderColor: color })} />
        </>
      );
    case 'link':
      return (
        <>
          <View style={box({ left: 2, top: 9.5, width: 12, height: 7, borderWidth: 2, borderColor: color, borderRadius: 3.5, transform: [{ rotate: '-45deg' }] })} />
          <View style={box({ left: 10, top: 7.5, width: 12, height: 7, borderWidth: 2, borderColor: color, borderRadius: 3.5, transform: [{ rotate: '-45deg' }] })} />
        </>
      );
    case 'sparkles':
      return (
        <>
          <View style={box({ left: 8.75, top: 4, width: 2.5, height: 16, borderRadius: 1.25, backgroundColor: color })} />
          <View style={box({ left: 2, top: 10.75, width: 16, height: 2.5, borderRadius: 1.25, backgroundColor: color })} />
          <View style={box({ left: 7, top: 9, width: 6, height: 6, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
          <View style={box({ left: 18, top: 2, width: 1.8, height: 6, borderRadius: 0.9, backgroundColor: color })} />
          <View style={box({ left: 15.9, top: 4.1, width: 6, height: 1.8, borderRadius: 0.9, backgroundColor: color })} />
          <View style={box({ left: 17, top: 17, width: 3.5, height: 3.5, borderRadius: 0.8, backgroundColor: color, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'send':
      return (
        <>
          <View style={box({ left: 10.75, top: 9, width: 2.5, height: 12, borderRadius: 1.25, backgroundColor: color })} />
          <View style={box({ left: 6.5, top: 7.5, width: 11, height: 11, borderLeftWidth: 2.5, borderTopWidth: 2.5, borderColor: color, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'fill':
      return (
        <>
          <View style={box({ left: 4.5, top: 4.5, width: 15, height: 15, backgroundColor: color, borderRadius: 7.5 })} />
          <View style={box({ left: 8, top: 7.5, width: 4.5, height: 4.5, backgroundColor: PANEL_BG, borderRadius: 2.25 })} />
        </>
      );
    case 'text':
      return (
        <Text
          allowFontScaling={false}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: 24,
            height: 24,
            textAlign: 'center',
            lineHeight: 24,
            color,
            fontSize: 19,
            fontWeight: '800',
          }}
        >
          A
        </Text>
      );
    case 'border':
      return (
        <>
          <View style={box({ left: 4, top: 4, width: 16, height: 16, borderWidth: 2.5, borderColor: color, borderRadius: 2, borderStyle: 'dashed' })} />
        </>
      );
    case 'radius':
      return (
        <>
          <View style={box({ left: 4, top: 4, width: 16, height: 16, borderWidth: 2.5, borderColor: color, borderTopLeftRadius: 10, borderTopRightRadius: 2, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 })} />
        </>
      );
    case 'shadow':
      return (
        <>
          <View style={box({ left: 3, top: 3, width: 12, height: 12, borderRadius: 2, backgroundColor: color })} />
          <View style={box({ left: 9, top: 9, width: 12, height: 12, borderWidth: 2, borderColor: color, borderRadius: 2 })} />
        </>
      );
    case 'brightness':
      return (
        <>
          <View style={box({ left: 8, top: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: color })} />
          <View style={box({ left: 11, top: 2, width: 2, height: 4, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 11, top: 18, width: 2, height: 4, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 2, top: 11, width: 4, height: 2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 18, top: 11, width: 4, height: 2, borderRadius: 1, backgroundColor: color })} />
        </>
      );
    case 'swipe':
      return (
        <>
          <View style={box({ left: 4.5, top: 4.5, width: 15, height: 15, borderRadius: 7.5, borderWidth: 2, borderColor: color, borderTopColor: 'transparent' })} />
          <View style={box({ left: 10.75, top: 2.5, width: 2.5, height: 9, borderRadius: 1.25, backgroundColor: color })} />
        </>
      );
    case 'theme':
      return (
        <>
          <View style={box({ left: 4, top: 4, width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: color, overflow: 'hidden' })}>
            <View style={{ position: 'absolute', left: 8, top: 0, width: 8, height: 16, backgroundColor: color }} />
          </View>
        </>
      );
    case 'navigation':
      return (
        <>
          <View style={box({ left: 3.5, top: 3.5, width: 17, height: 17, borderRadius: 8.5, borderWidth: 2, borderColor: color })} />
          <View style={box({ left: 9.5, top: 9.5, width: 5, height: 5, backgroundColor: color, borderRadius: 1, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'chevron-down':
      return (
        <>
          <View style={box({ left: 7, top: 7.5, width: 10, height: 10, borderRightWidth: 2.4, borderBottomWidth: 2.4, borderColor: color, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'chevron-up':
      return (
        <>
          <View style={box({ left: 7, top: 7.5, width: 10, height: 10, borderRightWidth: 2.4, borderBottomWidth: 2.4, borderColor: color, transform: [{ rotate: '-135deg' }] })} />
        </>
      );
    case 'grip':
      return (
        <>
          <View style={box({ left: 5, top: 6, width: 14, height: 2.2, borderRadius: 1.1, backgroundColor: color })} />
          <View style={box({ left: 5, top: 10.9, width: 14, height: 2.2, borderRadius: 1.1, backgroundColor: color })} />
          <View style={box({ left: 5, top: 15.8, width: 14, height: 2.2, borderRadius: 1.1, backgroundColor: color })} />
        </>
      );
    case 'view':
      return (
        <>
          <View style={box({ left: 4.5, top: 4.5, width: 15, height: 15, borderWidth: 2, borderColor: color, borderRadius: 2 })} />
        </>
      );
    case 'dock-top':
      return (
        <>
          <View style={box({ left: 3, top: 4, width: 18, height: 2.4, borderRadius: 1.2, backgroundColor: color })} />
          <View style={box({ left: 5, top: 10, width: 14, height: 8, borderRadius: 3, backgroundColor: color })} />
        </>
      );
    case 'dock-bottom':
      return (
        <>
          <View style={box({ left: 5, top: 6, width: 14, height: 8, borderRadius: 3, backgroundColor: color })} />
          <View style={box({ left: 3, top: 17.6, width: 18, height: 2.4, borderRadius: 1.2, backgroundColor: color })} />
        </>
      );
    case 'collapse':
      return (
        <>
          <View style={box({ left: 5, top: 8, width: 8, height: 8, borderLeftWidth: 2.4, borderBottomWidth: 2.4, borderColor: color, transform: [{ rotate: '45deg' }] })} />
          <View style={box({ left: 11, top: 8, width: 8, height: 8, borderRightWidth: 2.4, borderTopWidth: 2.4, borderColor: color, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'hide':
      return (
        <>
          <View style={box({ left: 18, top: 4, width: 2.4, height: 16, borderRadius: 1.2, backgroundColor: color })} />
          <View style={box({ left: 7, top: 8, width: 8, height: 8, borderRightWidth: 2.4, borderTopWidth: 2.4, borderColor: color, transform: [{ rotate: '45deg' }] })} />
        </>
      );
    case 'openui':
      return (
        <>
          <View style={box({ left: 2.5, top: 4, width: 19, height: 16, borderWidth: 2, borderColor: color, borderRadius: 3 })} />
          <View style={box({ left: 2.5, top: 4, width: 19, height: 5.5, backgroundColor: color, borderTopLeftRadius: 3, borderTopRightRadius: 3 })} />
          <View style={box({ left: 6, top: 12, width: 12, height: 2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 6, top: 15.5, width: 7, height: 2, borderRadius: 1, backgroundColor: color })} />
        </>
      );
    case 'reusables':
      return (
        <>
          <View style={box({ left: 3, top: 3, width: 8, height: 8, borderRadius: 2, backgroundColor: color })} />
          <View style={box({ left: 13, top: 3, width: 8, height: 8, borderRadius: 2, backgroundColor: color })} />
          <View style={box({ left: 3, top: 13, width: 8, height: 8, borderRadius: 2, backgroundColor: color })} />
          <View style={box({ left: 13, top: 13, width: 8, height: 8, borderRadius: 2, borderWidth: 2, borderColor: color })} />
        </>
      );
    case 'luce':
      return (
        <>
          <View style={box({ left: 5.5, top: 2, width: 13, height: 13, borderRadius: 6.5, borderWidth: 2, borderColor: color })} />
          <View style={box({ left: 10, top: 6.5, width: 4, height: 4, borderRadius: 2, backgroundColor: color })} />
          <View style={box({ left: 9, top: 16.5, width: 6, height: 2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 10, top: 19.5, width: 4, height: 2, borderRadius: 1, backgroundColor: color })} />
        </>
      );
    case 'sliders':
      return (
        <>
          <View style={box({ left: 3, top: 6, width: 18, height: 2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 3, top: 11, width: 18, height: 2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 3, top: 16, width: 18, height: 2, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 5, top: 3.5, width: 6, height: 6, borderRadius: 3, borderWidth: 2, borderColor: color, backgroundColor: PANEL_BG })} />
          <View style={box({ left: 13, top: 8.5, width: 6, height: 6, borderRadius: 3, borderWidth: 2, borderColor: color, backgroundColor: PANEL_BG })} />
          <View style={box({ left: 8, top: 13.5, width: 6, height: 6, borderRadius: 3, borderWidth: 2, borderColor: color, backgroundColor: PANEL_BG })} />
        </>
      );
    case 'placement-start':
      return (
        <>
          <View style={box({ left: 3, top: 3, width: 18, height: 18, borderWidth: 2, borderColor: color, borderRadius: 3 })} />
          <View style={box({ left: 6, top: 6, width: 12, height: 4, borderRadius: 1, backgroundColor: color })} />
          <View style={box({ left: 6, top: 12.5, width: 12, height: 1.8, borderRadius: 0.9, backgroundColor: color, opacity: 0.5 })} />
          <View style={box({ left: 6, top: 15.5, width: 12, height: 1.8, borderRadius: 0.9, backgroundColor: color, opacity: 0.5 })} />
        </>
      );
    case 'placement-end':
      return (
        <>
          <View style={box({ left: 3, top: 3, width: 18, height: 18, borderWidth: 2, borderColor: color, borderRadius: 3 })} />
          <View style={box({ left: 6, top: 6.7, width: 12, height: 1.8, borderRadius: 0.9, backgroundColor: color, opacity: 0.5 })} />
          <View style={box({ left: 6, top: 9.7, width: 12, height: 1.8, borderRadius: 0.9, backgroundColor: color, opacity: 0.5 })} />
          <View style={box({ left: 6, top: 14, width: 12, height: 4, borderRadius: 1, backgroundColor: color })} />
        </>
      );
  }
}

export function Icon({ name, size = 22, color = '#FFFFFF' }: IconProps) {
  const scale = size / 24;
  return (
    <View style={[styles.wrap, { width: size, height: size }]} pointerEvents="none">
      <View style={{ width: 24, height: 24, transform: [{ scale }] }}>
        <Glyph name={name} color={color} />
      </View>
    </View>
  );
}

export const ICON_BG = PANEL_BG;

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
