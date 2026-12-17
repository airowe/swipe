import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { revealOffset, useSwipe } from 'swipe';
import { GiftNote } from '../components/GiftNote';
import { Header } from '../components/Header';
import { ProductCard } from '../components/ProductCard';
import { TotalBar } from '../components/TotalBar';
import { PRODUCTS, type Product } from '../data/products';
import { Stage1Checks, type CheckTarget } from '../dev/Stage1Checks';
import type { ViewRefObject } from '../measureRef';

const SHOW_STAGE1_CHECKS = process.env.EXPO_PUBLIC_STAGE1_CHECKS === '1';
const TOP_INSET = 20;

export function ShopScreen() {
  const { selection, versionsShowing } = useSwipe();
  const listRef = useRef<FlatList<Product>>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({
    p1: 1,
    p2: 1,
    p3: 1,
  });
  const [note, setNote] = useState('');
  const [checksOpen, setChecksOpen] = useState(false);

  const headerRef = useRef(null) as ViewRefObject;
  const cardRef = useRef(null) as ViewRefObject;
  const badgeRef = useRef(null) as ViewRefObject;
  const stepperRef = useRef(null) as ViewRefObject;
  const noteRef = useRef(null) as ViewRefObject;

  useEffect(() => {
    if (!versionsShowing || !selection) return;
    const offset = revealOffset(selection.frame.top, TOP_INSET);
    if (offset <= 0) return;
    const timer = setTimeout(() => {
      listRef.current?.scrollToOffset({ offset, animated: false });
    }, 200);
    return () => clearTimeout(timer);
  }, [selection, versionsShowing]);

  const setQuantity = useCallback((id: string, next: number) => {
    setQuantities((current) => ({ ...current, [id]: next }));
  }, []);

  const total = useMemo(
    () => PRODUCTS.reduce((sum, product) => sum + product.price * (quantities[product.id] ?? 1), 0),
    [quantities],
  );
  const itemCount = useMemo(
    () => PRODUCTS.reduce((sum, product) => sum + (quantities[product.id] ?? 1), 0),
    [quantities],
  );

  const targets: CheckTarget[] = useMemo(
    () => [
      {
        label: 'Header',
        expectedName: 'Header',
        expectedFile: 'src/components/Header.tsx',
        ref: headerRef,
      },
      {
        label: 'ProductCard',
        expectedName: 'ProductCard',
        expectedFile: 'src/components/ProductCard.tsx',
        ref: cardRef,
      },
      {
        label: 'Badge (inside ProductCard)',
        expectedName: 'Badge',
        expectedFile: 'src/components/Badge.tsx',
        ref: badgeRef,
      },
      {
        label: 'QuantityStepper (inside ProductCard)',
        expectedName: 'QuantityStepper',
        expectedFile: 'src/components/QuantityStepper.tsx',
        ref: stepperRef,
      },
      {
        label: 'GiftNote',
        expectedName: 'GiftNote',
        expectedFile: 'src/components/GiftNote.tsx',
        ref: noteRef,
      },
    ],
    [],
  );

  return (
    <View style={styles.safe}>
      <FlatList
        ref={listRef}
        data={versionsShowing ? PRODUCTS.slice(0, 1) : PRODUCTS}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.content, versionsShowing && styles.contentPreviewing]}
        ListHeaderComponent={<Header ref={headerRef} />}
        renderItem={({ item }) => (
          <ProductCard
            ref={item.id === 'p1' ? cardRef : undefined}
            badgeRef={item.id === 'p1' ? badgeRef : undefined}
            stepperRef={item.id === 'p1' ? stepperRef : undefined}
            product={item}
            quantity={quantities[item.id] ?? 1}
            onQuantityChange={(next) => setQuantity(item.id, next)}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListFooterComponent={
          <View style={styles.footer}>
            <GiftNote ref={noteRef} value={note} onChange={setNote} />
            <TotalBar total={total} itemCount={itemCount} />
          </View>
        }
      />

      {SHOW_STAGE1_CHECKS ? (
        <Pressable
          testID="open-checks"
          style={styles.checksButton}
          onPress={() => setChecksOpen(true)}
        >
          <Text style={styles.checksButtonText}>Stage 1 checks</Text>
        </Pressable>
      ) : null}

      <Stage1Checks visible={checksOpen} onClose={() => setChecksOpen(false)} targets={targets} />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    paddingTop: 62,
    backgroundColor: '#FAFAF9',
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 96,
  },
  contentPreviewing: {
    paddingBottom: 220,
  },
  separator: {
    height: 12,
  },
  footer: {
    gap: 14,
    paddingTop: 16,
  },
  checksButton: {
    position: 'absolute',
    left: 16,
    bottom: 28,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#E5E7EB',
  },
  checksButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
  },
});
