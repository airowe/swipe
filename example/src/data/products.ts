export type Product = {
  id: string;
  name: string;
  price: number;
  blurb: string;
  badge?: string;
};

export const PRODUCTS: Product[] = [
  {
    id: 'p1',
    name: 'Citrus Grove Candle',
    price: 28,
    blurb: 'Bergamot, grapefruit peel and a little smoke. 40 hour burn.',
    badge: 'Bestseller',
  },
  {
    id: 'p2',
    name: 'Washed Linen Throw',
    price: 64,
    blurb: 'Stonewashed flax that gets softer every wash.',
    badge: 'New',
  },
  {
    id: 'p3',
    name: 'Speckled Stoneware Mug',
    price: 22,
    blurb: 'Hand-thrown, glazed in small batches.',
  },
];
