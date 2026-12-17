import { StyleSheet, Text, View } from 'react-native';
import type { Product } from '../data/products';
import type { ViewRef, ViewRefObject } from '../measureRef';
import { Badge } from './Badge';
import { QuantityStepper } from './QuantityStepper';

type ProductCardProps = {
  product: Product;
  quantity: number;
  onQuantityChange: (next: number) => void;
  ref?: ViewRef;
  badgeRef?: ViewRefObject;
  stepperRef?: ViewRefObject;
};

export function ProductCard({
  product,
  quantity,
  onQuantityChange,
  ref,
  badgeRef,
  stepperRef,
}: ProductCardProps) {
  return (
    <View ref={ref} style={styles.card}>
      <View style={styles.topRow}>
        <Text style={styles.name}>{product.name}</Text>
        {product.badge ? <Badge ref={badgeRef} label={product.badge} /> : null}
      </View>
      <Text style={styles.blurb}>{product.blurb}</Text>
      <View style={styles.bottomRow}>
        <Text style={styles.price}>${product.price}</Text>
        <QuantityStepper ref={stepperRef} value={quantity} onChange={onQuantityChange} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: '#FFFFFF',
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  name: {
    flexShrink: 1,
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
  blurb: {
    fontSize: 14,
    lineHeight: 20,
    color: '#4B5563',
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  price: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
});
