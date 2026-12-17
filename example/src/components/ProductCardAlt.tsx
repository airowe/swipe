import { StyleSheet, Text, View } from 'react-native';
import type { Product } from '../data/products';
import type { ViewRef, ViewRefObject } from '../measureRef';
import { Badge } from './Badge';
import { QuantityStepper } from './QuantityStepper';

export const altCardState = { renders: 0 };

type ProductCardAltProps = {
  product: Product;
  quantity: number;
  onQuantityChange: (next: number) => void;
  ref?: ViewRef;
  badgeRef?: ViewRefObject;
  stepperRef?: ViewRefObject;
};

export function ProductCardAlt({
  product,
  quantity,
  onQuantityChange,
  ref,
  badgeRef,
  stepperRef,
}: ProductCardAltProps) {
  altCardState.renders += 1;
  return (
    <View ref={ref} style={styles.card}>
      <Badge ref={badgeRef} label={product.badge ? `${product.badge} · redesigned` : 'Redesigned'} />
      <Text style={styles.name}>{product.name}</Text>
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
    padding: 18,
    borderRadius: 16,
    backgroundColor: '#111827',
    gap: 8,
  },
  name: {
    fontSize: 19,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  blurb: {
    fontSize: 14,
    lineHeight: 20,
    color: '#D1D5DB',
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  price: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FDE68A',
  },
});
