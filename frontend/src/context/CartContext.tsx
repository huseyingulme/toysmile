import { useCallback, useContext, createContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';

export interface CartItem {
  product: import('../types').ProductItem;
  quantity: number;
}

interface CartContextValue {
  items: CartItem[];
  totalLines: number;
  totalUnits: number;
  subtotal: number;
  vatTotal: number;
  grandTotal: number;
  addItem: (product: CartItem['product'], quantity: number) => void;
  addMultiple: (entries: Array<{ product: CartItem['product']; quantity: number }>) => void;
  updateQuantity: (productCode: string, quantity: number) => void;
  removeItem: (productCode: string) => void;
  clearCart: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function roundMoney(v: number): number {
  return Math.round(v * 100) / 100;
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const storageKey = user?.CustomerCode ? `ramco_b2b_cart_${user.CustomerCode}` : null;
  const [items, setItems] = useState<CartItem[]>([]);

  useEffect(() => {
    if (!storageKey) {
      setItems([]);
      return;
    }
    try {
      const raw = localStorage.getItem(storageKey);
      setItems(raw ? (JSON.parse(raw) as CartItem[]) : []);
    } catch {
      setItems([]);
    }
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    localStorage.setItem(storageKey, JSON.stringify(items));
  }, [items, storageKey]);

  const addItem = useCallback((product: CartItem['product'], quantity: number) => {
    if (quantity <= 0) return;
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.product.ProductCode === product.ProductCode);
      if (idx >= 0) {
        const next = [...prev];
        const nextQty = Math.min(product.StockQuantity, next[idx].quantity + quantity);
        next[idx] = { product, quantity: Math.max(1, nextQty) };
        return next;
      }
      return [...prev, { product, quantity: Math.min(product.StockQuantity, quantity) }];
    });
  }, []);

  const addMultiple = useCallback(
    (entries: Array<{ product: CartItem['product']; quantity: number }>) => {
      setItems((prev) => {
        const map = new Map<string, CartItem>();
        for (const item of prev) map.set(item.product.ProductCode, item);
        for (const entry of entries) {
          if (entry.quantity <= 0 || entry.product.StockQuantity <= 0) continue;
          const existing = map.get(entry.product.ProductCode);
          const combined = (existing?.quantity ?? 0) + entry.quantity;
          map.set(entry.product.ProductCode, {
            product: entry.product,
            quantity: Math.min(entry.product.StockQuantity, combined),
          });
        }
        return Array.from(map.values());
      });
    },
    [],
  );

  const removeItem = useCallback((productCode: string) => {
    setItems((prev) => prev.filter((i) => i.product.ProductCode !== productCode));
  }, []);

  const updateQuantity = useCallback(
    (productCode: string, quantity: number) => {
      if (quantity <= 0) {
        removeItem(productCode);
        return;
      }
      setItems((prev) =>
        prev.map((i) =>
          i.product.ProductCode === productCode
            ? { ...i, quantity: Math.min(i.product.StockQuantity || quantity, quantity) }
            : i,
        ),
      );
    },
    [removeItem],
  );

  const clearCart = useCallback(() => setItems([]), []);

  const summary = useMemo(() => {
    let subtotal = 0;
    let vatTotal = 0;
    let totalUnits = 0;
    for (const item of items) {
      const lineSub = roundMoney(item.product.CustomerPrice * item.quantity);
      const lineVat = roundMoney((lineSub * item.product.VatRate) / 100);
      subtotal = roundMoney(subtotal + lineSub);
      vatTotal = roundMoney(vatTotal + lineVat);
      totalUnits += item.quantity;
    }
    return {
      totalLines: items.length,
      totalUnits,
      subtotal,
      vatTotal,
      // Fiyatlar KDV dahil kabul edilir: genel toplam = ara toplam.
      grandTotal: subtotal,
    };
  }, [items]);

  const value = useMemo(
    () => ({ items, ...summary, addItem, addMultiple, updateQuantity, removeItem, clearCart }),
    [items, summary, addItem, addMultiple, updateQuantity, removeItem, clearCart],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
