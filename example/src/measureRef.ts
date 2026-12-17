import type { ComponentRef, Ref, RefObject } from 'react';
import type { View } from 'react-native';

export type ViewRef = Ref<ComponentRef<typeof View>>;
export type ViewRefObject = RefObject<ComponentRef<typeof View> | null>;
