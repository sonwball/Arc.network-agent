import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createPublicClient, createWalletClient, encodeFunctionData, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_EXPLORER_URL } from './arc-chain.mjs';
import { loadPrivateKey } from './load-private-key.mjs';

const apiBase = process.env.API_BASE_URL || `http://127.0.0.1:${process.env.PORT || 8091}`;
const amount = process.argv[2] || '0.000001';
const root = process.cwd();
const artifact = JSON.parse(await readFile(path.join(root, 'artifacts', 'ArcPaymentReceipt.json'), 'utf8'));
const account = privateKeyToAccount(loadPrivateKey());
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http() });

async function request(pathname, options = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

const created = await request('/api/orders', {
  method: 'POST',
  body: JSON.stringify({ amount, label: 'server-order-smoke', customerAddress: account.address }),
});
const order = created.order;

const hash = await walletClient.sendTransaction({
  account,
  to: order.contractAddress,
  value: BigInt(order.amountWei),
  data: encodeFunctionData({ abi: artifact.abi, functionName: 'pay', args: [order.memo] }),
});
await publicClient.waitForTransactionReceipt({ hash });

const confirmed = await request(`/api/orders/${order.id}/confirm`, {
  method: 'POST',
  body: JSON.stringify({ txHash: hash }),
});

console.log(`Order: ${confirmed.order.id}`);
console.log(`Status: ${confirmed.order.status}`);
console.log(`Amount: ${formatEther(BigInt(confirmed.order.amountWei))} native USDC`);
console.log(`Tx: ${ARC_EXPLORER_URL}/tx/${hash}`);
