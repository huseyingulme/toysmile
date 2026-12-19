import { Router } from 'express';
import { z } from 'zod';
import {
  BusinessError,
  createOrderAtomic,
  getOrdersForCustomer,
  StockConflictError,
} from '../db/repository.js';
import { requireAuth, requireCustomer } from '../middleware/auth.js';

export const ordersRouter = Router();

ordersRouter.use(requireAuth, requireCustomer);

ordersRouter.get('/my', async (req, res, next) => {
  try {
    const customerCode = req.auth!.CustomerCode!;
    const orders = await getOrdersForCustomer(customerCode);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productCode: z.string().trim().min(1),
        quantity: z.number().int().positive().max(100000),
      }),
    )
    .min(1, 'Sepette en az 1 ürün olmalıdır.'),
  orderNote: z.string().max(1000).optional(),
});

ordersRouter.post('/', async (req, res, next) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz sipariş verisi.' });
    return;
  }

  try {
    const order = await createOrderAtomic({
      customerCode: req.auth!.CustomerCode!,
      customerName: req.auth!.CustomerName || req.auth!.CustomerCode!,
      userId: req.auth!.UserID,
      items: parsed.data.items,
      orderNote: parsed.data.orderNote,
    });
    res.status(201).json({ order });
  } catch (err) {
    if (err instanceof StockConflictError) {
      res.status(409).json({
        error: err.message,
        code: 'STOCK_CONFLICT',
        conflicts: err.details,
      });
      return;
    }
    if (err instanceof BusinessError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    next(err);
  }
});
