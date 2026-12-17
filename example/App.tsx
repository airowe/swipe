import { StatusBar } from 'expo-status-bar';
import { SwipeProvider } from 'swipe';
import { ShopScreen } from './src/screens/ShopScreen';

export default function App() {
  return (
    <SwipeProvider>
      <StatusBar style="dark" />
      <ShopScreen />
    </SwipeProvider>
  );
}
