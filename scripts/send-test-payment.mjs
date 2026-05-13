import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createPublicClient, createWalletClient, encodeFunctionData, formatEther, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_EXPLORER_URL } from './arc-chain.mjs';
import { loadPrivateKey } from './load-private-key.mjs';

const root = process.cwd();
const artifact = JSON.parse(await readFile(path.join(root, 'artifacts', 'ArcPaymentReceipt.json'), 'utf8'));
const deployment = JSON.parse(await readFile(path.join(root, 'deployments', 'arc-testnet.json'), 'utf8'));
const account = privateKeyToAccount(loadPrivateKey());
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http() });
const value = parseEther(process.argv[2] || '0.000001');
const reference = process.argv[3] || 'server-smoke-' + Date.now();
const balance = await publicClient.getBalance({ address: account.address });

console.log('Sender: ' + account.address);
console.log('Balance: ' + formatEther(balance) + ' native USDC');
console.log('Payment: ' + formatEther(value) + ' native USDC');
if (balance <= value) {
  throw new Error('Insufficient balance for test payment plus gas.');
}

const hash = await walletClient.sendTransaction({
  to: deployment.address,
  value,
  data: encodeFunctionData({ abi: artifact.abi, functionName: 'pay', args: [reference] }),
});
console.log('Payment tx: ' + hash);
console.log(ARC_EXPLORER_URL + '/tx/' + hash);
await publicClient.waitForTransactionReceipt({ hash });
console.log('Payment confirmed.');
