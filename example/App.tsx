import { StatusBar } from 'expo-status-bar';
import { SwipeProvider } from 'swipe';
import { pickReferenceImage } from './src/attachImage';
import { ShopScreen } from './src/screens/ShopScreen';

export default function App() {
  return (
    <SwipeProvider pickImage={pickReferenceImage}>
      <StatusBar style="dark" />
      <ShopScreen />
    </SwipeProvider>
  );
}
