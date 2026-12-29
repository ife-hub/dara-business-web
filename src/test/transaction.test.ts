import { describe, expect, it } from 'vitest';
import { lineTotals, transactionItems, type TxLine } from '../modals/TransactionModal';

const line = (p: Partial<TxLine>): TxLine => ({ name: 'Braids', qty: 1, price: 10000, discount: 0, discountType: '%', staffIds: [], usages: [], ...p });

describe('Add transaction lines', () => {
  it('takes the discount off each service, as % or ₦', () => {
    expect(lineTotals(line({ qty: 2, discount: 10 }))).toEqual({ gross: 20000, net: 18000, percent: 10 });
    expect(lineTotals(line({ discount: 2500, discountType: '₦' }))).toEqual({ gross: 10000, net: 7500, percent: 25 });
    expect(lineTotals(line({ discount: 99999, discountType: '₦' })).net).toBe(0);
  });

  it('sends each service with its staff and the products it used', () => {
    const items = transactionItems([
      line({ staffIds: [3, 5], usages: [{ productId: 9, qty: 2 }, { productId: '', qty: 1 }] }),
      line({ name: 'Wash', price: 3000, discount: 500, discountType: '₦' }),
    ], new Map([[9, 1500]]));
    expect(items[0]).toMatchObject({ productOrService: 'Braids', amount: 10000, staffIds: [3, 5], inventoryUsages: [{ inventoryItemId: 9, quantityUsed: 2, unitPrice: 1500 }] });
    expect(items[1]).toMatchObject({ productOrService: 'Wash', amount: 2500, originalAmount: 3000, unitPrice: 3000, staffIds: undefined, inventoryUsages: undefined });
  });
});
