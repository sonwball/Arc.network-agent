import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { existsSync } from 'node:fs';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatEther, parseEther } from 'viem';
import {
  createOrder,
  getOrder,
  listOrders,
  listWebhookEvents,
  markOrderPaid,
  saveWebhookEvent,
} from './db.mjs';
import { confirmOrderPayment, getContractTotals, getPaymentConfig } from './chain.mjs';
import { getAppKitStatus, getCircleConfigStatus } from './circle.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();
const port = Number(process.env.PORT || 8080);

function verifyCircleSignature(rawBody, signature) {
  const secret = process.env.CIRCLE_WEBHOOK_SECRET;
  if (!secret) return { checked: false, ok: true };
  if (!signature) return { checked: true, ok: false };

  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const left = Buffer.from(signature.replace(/^sha256=/, ''), 'hex');
  const right = Buffer.from(expected, 'hex');
  return { checked: true, ok: left.length === right.length && timingSafeEqual(left, right) };
}

app.post('/api/webhooks/circle', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  const rawBody = req.body?.toString('utf8') || '{}';
  const signature = req.header('circle-signature') || req.header('x-circle-signature');
  const signatureResult = verifyCircleSignature(rawBody, signature);
  if (!signatureResult.ok) {
    return res.status(401).json({ ok: false, error: 'Invalid Circle webhook signature.' });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    payload = { rawBody };
  }

  const eventId = payload.id || payload.notificationId || payload.eventId || randomUUID();
  const eventType = payload.type || payload.notificationType || payload.eventType || 'circle.event';
  const orderId = payload?.data?.metadata?.orderId || payload?.metadata?.orderId || null;

  saveWebhookEvent({
    id: eventId,
    provider: 'circle',
    eventType,
    orderId,
    payload: {
      ...payload,
      signatureChecked: signatureResult.checked,
    },
  });

  res.json({ ok: true, eventId, orderId, signatureChecked: signatureResult.checked });
});

app.use(cors({ origin: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_req, res, next) => {
  try {
    res.json({
      ok: true,
      payment: getPaymentConfig(),
      totals: await getContractTotals(),
      circle: getCircleConfigStatus(),
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/config', (_req, res) => {
  res.json({
    payment: getPaymentConfig(),
    circle: getCircleConfigStatus(),
  });
});

app.get('/api/circle/app-kit/status', async (_req, res, next) => {
  try {
    res.json(await getAppKitStatus());
  } catch (error) {
    next(error);
  }
});

app.post('/api/orders', (req, res, next) => {
  try {
    const amountDecimal = String(req.body?.amount || '').trim();
    if (!amountDecimal) throw new Error('amount is required.');
    const amountWei = parseEther(amountDecimal);
    if (amountWei <= 0n) throw new Error('amount must be greater than zero.');

    const { chainId, contract } = getPaymentConfig();
    const order = createOrder({
      amountDecimal,
      amountWei: amountWei.toString(),
      chainId,
      contractAddress: contract.address,
      metadata: {
        label: req.body?.label || '',
        customerAddress: req.body?.customerAddress || '',
      },
    });

    res.status(201).json({
      order,
      payment: {
        to: order.contractAddress,
        amount: amountDecimal,
        amountWei: amountWei.toString(),
        memo: order.memo,
        explorer: contract.explorer,
      },
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/orders', (req, res) => {
  res.json({ orders: listOrders(req.query.limit) });
});

app.get('/api/orders/:id', (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  res.json({ order });
});

app.post('/api/orders/:id/confirm', async (req, res, next) => {
  try {
    const order = getOrder(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    const confirmation = await confirmOrderPayment({ order, txHash: req.body?.txHash });
    const paid = markOrderPaid(order.id, confirmation);
    res.json({ order: paid, confirmation });
  } catch (error) {
    next(error);
  }
});

app.get('/api/webhooks/events', (req, res) => {
  res.json({ events: listWebhookEvents(req.query.limit) });
});

app.get('/api/contract/totals', async (_req, res, next) => {
  try {
    res.json(await getContractTotals());
  } catch (error) {
    next(error);
  }
});

const distPath = path.join(projectRoot, 'dist');
if (existsSync(distPath)) {
  app.use(express.static(distPath));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      return res.sendFile(path.join(distPath, 'index.html'));
    }
    next();
  });
}

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(400).json({ error: error.message || 'Request failed.' });
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Arc Developer Lab API listening on http://0.0.0.0:${port}`);
  console.log(`Contract balance is served from ${formatEther(0n)} placeholder-free health checks at /api/health`);
});
