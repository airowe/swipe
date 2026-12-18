import { StatusBar } from 'expo-status-bar';
import { SwipeProvider } from 'swipe';
import { pickReferenceImage } from './src/attachImage';
import { ShopScreen } from './src/screens/ShopScreen';
import { useVoiceRecorder } from './src/voiceRecorder';

export default function App() {
  const voice = useVoiceRecorder();
  return (
    <SwipeProvider pickImage={pickReferenceImage} voice={voice}>
      <StatusBar style="dark" />
      <ShopScreen />
    </SwipeProvider>
  );
}
