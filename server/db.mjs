import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(projectRoot, 'data');
mkdirSync(dataDir, { recursive: true });

const dbPath = process.env.DB_PATH || path.join(dataDir, 'arc-lab.sqlite');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    memo TEXT NOT NULL UNIQUE,
    amount_decimal TEXT NOT NULL,
    amount_wei TEXT NOT NULL,
    payer TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    tx_hash TEXT,
    receipt_id TEXT,
    chain_id INTEGER NOT NULL,
    contract_address TEXT NOT NULL,
    created_at TEXT NOT NULL,
    paid_at TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS webhook_events (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    event_type TEXT NOT NULL,
    order_id TEXT,
    payload_json TEXT NOT NULL,
    received_at TEXT NOT NULL
  );
`);

function nowIso() {
  return new Date().toISOString();
}

function mapOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    memo: row.memo,
    amountDecimal: row.amount_decimal,
    amountWei: row.amount_wei,
    payer: row.payer,
    status: row.status,
    txHash: row.tx_hash,
    receiptId: row.receipt_id,
    chainId: row.chain_id,
    contractAddress: row.contract_address,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    metadata: JSON.parse(row.metadata_json || '{}'),
  };
}

export function createOrder({ amountDecimal, amountWei, chainId, contractAddress, metadata = {} }) {
  const id = `ord_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const memo = id;
  db.prepare(`
    INSERT INTO orders (
      id, memo, amount_decimal, amount_wei, status, chain_id, contract_address, created_at, metadata_json
    ) VALUES (
      @id, @memo, @amountDecimal, @amountWei, 'pending', @chainId, @contractAddress, @createdAt, @metadataJson
    )
  `).run({
    id,
    memo,
    amountDecimal,
    amountWei,
    chainId,
    contractAddress,
    createdAt: nowIso(),
    metadataJson: JSON.stringify(metadata),
  });
  return getOrder(id);
}

export function getOrder(id) {
  return mapOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(id));
}

export function listOrders(limit = 50) {
  return db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(Number(limit) || 50, 200)))
    .map(mapOrder);
}

export function markOrderPaid(id, { payer, txHash, receiptId, amountWei }) {
  db.prepare(`
    UPDATE orders
    SET status = 'paid',
        payer = @payer,
        tx_hash = @txHash,
        receipt_id = @receiptId,
        amount_wei = @amountWei,
        paid_at = COALESCE(paid_at, @paidAt)
    WHERE id = @id
  `).run({
    id,
    payer,
    txHash,
    receiptId,
    amountWei,
    paidAt: nowIso(),
  });
  return getOrder(id);
}

export function saveWebhookEvent({ id, provider, eventType, orderId, payload }) {
  db.prepare(`
    INSERT OR REPLACE INTO webhook_events (
      id, provider, event_type, order_id, payload_json, received_at
    ) VALUES (
      @id, @provider, @eventType, @orderId, @payloadJson, @receivedAt
    )
  `).run({
    id,
    provider,
    eventType,
    orderId,
    payloadJson: JSON.stringify(payload),
    receivedAt: nowIso(),
  });
}

export function listWebhookEvents(limit = 50) {
  return db.prepare(`
    SELECT id, provider, event_type AS eventType, order_id AS orderId, payload_json AS payloadJson, received_at AS receivedAt
    FROM webhook_events
    ORDER BY received_at DESC
    LIMIT ?
  `).all(Math.max(1, Math.min(Number(limit) || 50, 200))).map((row) => ({
    ...row,
    payload: JSON.parse(row.payloadJson || '{}'),
    payloadJson: undefined,
  }));
}
