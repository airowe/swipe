import { describe, expect, it } from 'bun:test';
import { createLoadOrder } from './loadOrder';

describe('createLoadOrder', () => {
  it('shows loads that finish in the order they started', () => {
    const order = createLoadOrder();
    const first = order.start();
    const second = order.start();
    expect([first(), second()]).toEqual([true, true]);
  });

  it('refuses an older load once a newer one is shown', () => {
    const order = createLoadOrder();
    const first = order.start();
    const second = order.start();
    expect([second(), first()]).toEqual([true, false]);
  });

  it('shows an older load when the newer one never finished', () => {
    const order = createLoadOrder();
    const first = order.start();
    order.start();
    expect(first()).toBe(true);
  });
});
