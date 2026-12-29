import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../api/client';
import { useCatalog, useCustomers, useStaff } from '../api/hooks';
import { Icon } from '../components/Icon';
import { Modal, useUi } from '../components/Ui';
import { METHODS, methodValue } from '../lib/bookings';
import { naira } from '../lib/format';

interface Usage { productId: number | ''; qty: number }
export interface TxLine {
  name: string; qty: number; price: number;
  discount: number; discountType: '%' | '₦';
  staffIds: number[]; usages: Usage[];
}

const NEW = 'new';

/** What a line comes to: quantity × price, less its discount (never below ₦0). */
export function lineTotals(l: TxLine) {
  const gross = Math.max(0, l.qty) * Math.max(0, l.price);
  const off = l.discountType === '%' ? gross * Math.min(100, Math.max(0, l.discount)) / 100 : Math.min(gross, Math.max(0, l.discount));
  const net = Math.round((gross - off) * 100) / 100;
  return { gross, net, percent: gross > 0 ? Math.round((off / gross) * 10000) / 100 : 0 };
}

/** The items array POST /transactions/create takes: one entry per service, its staff and the products it used. */
export function transactionItems(lines: TxLine[], prices: Map<number, number>) {
  return lines.map((l) => {
    const t = lineTotals(l);
    const usages = l.usages.filter((u) => u.productId !== '' && u.qty > 0);
    return {
      productOrService: l.name.trim(),
      quantity: Math.max(1, l.qty),
      unitPrice: l.price,
      originalAmount: t.gross,
      lineDiscountPercent: t.percent || undefined,
      amount: t.net,
      staffIds: l.staffIds.length ? l.staffIds : undefined,
      inventoryUsages: usages.length
        ? usages.map((u) => ({ inventoryItemId: Number(u.productId), quantityUsed: u.qty, unitPrice: prices.get(Number(u.productId)) }))
        : undefined,
    };
  });
}

export function TransactionModal({ customerId: initialCustomer }: { customerId?: number }) {
  const ui = useUi();
  const qc = useQueryClient();
  const customers = useCustomers();
  const catalog = useCatalog();
  const staffQ = useStaff();
  const staff = (staffQ.data?.staff ?? []).filter((s) => s.active);
  const services = catalog.data?.services ?? [];
  const products = catalog.data?.products ?? [];
  const all = useMemo(() => [...services, ...products], [services, products]);
  const prices = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products]);
  const sorted = [...(customers.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  const [customerId, setCustomerId] = useState<number | '' | typeof NEW>(initialCustomer ?? '');
  const [newCustomer, setNewCustomer] = useState({ name: '', phone: '' });
  const blank = (): TxLine => ({ name: '', qty: 1, price: 0, discount: 0, discountType: '%', staffIds: [], usages: [] });
  const [lines, setLines] = useState<TxLine[]>([blank()]);
  const [method, setMethod] = useState<string>(METHODS[0]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (customerId === '' && sorted[0]) setCustomerId(sorted[0].id); }, [sorted, customerId]);

  const setLine = (i: number, patch: Partial<TxLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickName = (i: number, name: string) => {
    const known = all.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    setLine(i, known ? { name, price: known.price } : { name });
  };
  const toggleStaff = (i: number, id: number) =>
    setLine(i, { staffIds: lines[i].staffIds.includes(id) ? lines[i].staffIds.filter((x) => x !== id) : [...lines[i].staffIds, id] });
  const setUsage = (i: number, k: number, patch: Partial<Usage>) =>
    setLine(i, { usages: lines[i].usages.map((u, j) => (j === k ? { ...u, ...patch } : u)) });

  const total = lines.reduce((s, l) => s + lineTotals(l).net, 0);

  const save = async () => {
    if (customerId === '' ) return setErr('Choose the customer, or pick "New customer".');
    if (customerId === NEW && (!newCustomer.name.trim() || !newCustomer.phone.trim())) return setErr("Enter the new customer's name and phone number.");
    const bad = lines.findIndex((l) => !l.name.trim() || l.qty < 1);
    if (bad >= 0) return setErr(`Service ${bad + 1}: choose or type what was done, with a quantity of at least 1.`);
    const empty = lines.findIndex((l) => l.usages.some((u) => u.productId !== '' && u.qty < 1));
    if (empty >= 0) return setErr(`Service ${empty + 1}: enter how many of each product was used.`);
    if (total <= 0) return setErr('The total is ₦0. Enter a price for the service.');
    setBusy(true);
    try {
      let cid = customerId as number;
      if (customerId === NEW) {
        // Adding someone who's already a customer returns their existing record.
        const res = await post<{ data: { customerId: number } }>('/logbook', { name: newCustomer.name.trim(), phoneRef: newCustomer.phone.trim() });
        cid = res.data.customerId;
        setCustomerId(cid);
      }
      await post('/transactions/create', { customerId: cid, paymentType: methodValue(method), items: transactionItems(lines, prices) });
      await qc.invalidateQueries();
      ui.closeModal();
      ui.toast(naira(total) + ' recorded');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not record the transaction.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Add transaction" sub="Each service the customer had, who did it and what it used." size="wide"
      footer={<>
        <span className="left tx-total">Total <b className="tnum">{naira(total)}</b></span>
        <button className="btn" onClick={ui.closeModal}>Cancel</button>
        <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Add transaction'}</button>
      </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <datalist id="tx-items">{all.map((x) => <option key={x.id + x.name} value={x.name} />)}</datalist>
        <div className="grid2">
          <div className="field"><label>Customer</label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value === NEW ? NEW : Number(e.target.value))}>
              {!sorted.length && <option value="">{customers.isLoading ? 'Loading…' : 'No customers yet'}</option>}
              <option value={NEW}>+ New customer</option>
              {sorted.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field"><label>Payment method</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
          </div>
        </div>
        {customerId === NEW && (
          <div className="grid2">
            <div className="field"><label>New customer's name</label><input value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} placeholder="e.g. Funmi Adebayo" /></div>
            <div className="field"><label>Phone number</label><input type="tel" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} placeholder="0800 000 0000" /></div>
          </div>
        )}

        {lines.map((l, i) => {
          const t = lineTotals(l);
          return (
            <fieldset className="tx-line" key={i}>
              <div className="tx-line-h">
                <b>Service {i + 1}</b>
                <span className="tnum">{naira(t.net)}{t.net !== t.gross && <> <s className="muted">{naira(t.gross)}</s></>}</span>
                {lines.length > 1 && <button type="button" className="icon-btn bare" aria-label={`Remove service ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Icon name="trash" /></button>}
              </div>
              <div className="tx-grid">
                <div className="field"><label>Service or product</label>
                  <input list="tx-items" value={l.name} onChange={(e) => pickName(i, e.target.value)} placeholder="Pick or type a new one" />
                </div>
                <div className="field"><label>Qty</label><input type="number" min={1} value={l.qty} onChange={(e) => setLine(i, { qty: Math.max(0, Number(e.target.value) || 0) })} /></div>
                <div className="field"><label>Price each (₦)</label><input type="number" min={0} step={500} value={l.price || ''} onChange={(e) => setLine(i, { price: Math.max(0, Number(e.target.value) || 0) })} /></div>
                <div className="field"><label>Discount</label>
                  <div className="tx-disc">
                    <input type="number" min={0} value={l.discount || ''} placeholder="0" onChange={(e) => setLine(i, { discount: Math.max(0, Number(e.target.value) || 0) })} />
                    <select aria-label="Discount type" value={l.discountType} onChange={(e) => setLine(i, { discountType: e.target.value as '%' | '₦' })}><option>%</option><option>₦</option></select>
                  </div>
                </div>
              </div>

              {staff.length > 0 && (
                <div className="field"><label>Staff who did it <span className="hint">they share this service's amount; it counts as 1 job each</span></label>
                  <div className="checks">{staff.map((s) => (
                    <label key={s.id} className="check"><input type="checkbox" checked={l.staffIds.includes(s.id)} onChange={() => toggleStaff(i, s.id)} /> {s.name}</label>
                  ))}</div>
                </div>
              )}

              <div className="field"><label>Products used <span className="hint">taken out of stock</span></label>
                {l.usages.map((u, k) => {
                  const p = products.find((x) => x.id === u.productId);
                  return (
                    <div className="tx-use" key={k}>
                      <select aria-label="Product used" value={u.productId} onChange={(e) => setUsage(i, k, { productId: e.target.value ? Number(e.target.value) : '' })}>
                        <option value="">Choose a product</option>
                        {products.map((x) => <option key={x.id} value={x.id}>{x.name}{x.quantity != null ? ` (${x.quantity} in stock)` : ''}</option>)}
                      </select>
                      <input type="number" min={1} aria-label="Quantity used" value={u.qty} onChange={(e) => setUsage(i, k, { qty: Math.max(0, Number(e.target.value) || 0) })} />
                      <span className="muted tnum">{p ? naira(p.price) + ' each' : ''}</span>
                      <button type="button" className="icon-btn bare" aria-label="Remove product" onClick={() => setLine(i, { usages: l.usages.filter((_, j) => j !== k) })}><Icon name="x" /></button>
                    </div>
                  );
                })}
                {products.length > 0
                  ? <button type="button" className="btn sm" onClick={() => setLine(i, { usages: [...l.usages, { productId: '', qty: 1 }] })}><Icon name="plus" />Add product used</button>
                  : <span className="hint">No products in your catalog yet.</span>}
              </div>
            </fieldset>
          );
        })}

        <button type="button" className="btn" onClick={() => setLines([...lines, blank()])}><Icon name="plus" />Add another service</button>
        {err && <p className="form-error">{err}</p>}
      </form>
    </Modal>
  );
}
