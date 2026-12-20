import { SwipeProvider as BaseSwipeProvider, type SwipeProviderProps } from './SwipeProvider';
import { loadOnDeviceAssistant } from './onDeviceExpo';

export {
  useSwipe,
  DEFAULT_SERVER_URL,
  type SwipeContextValue,
  type SwipeProviderProps,
} from './SwipeProvider';

export type ExpoSwipeProviderProps = Omit<SwipeProviderProps, 'onDeviceRuntime'>;

export function SwipeProvider(props: ExpoSwipeProviderProps) {
  return <BaseSwipeProvider {...props} onDeviceRuntime={loadOnDeviceAssistant} />;
}
