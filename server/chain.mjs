import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  formatEther,
  http,
  isAddress,
  parseEventLogs,
} from 'viem';
import { arcTestnet, ARC_CHAIN_ID, ARC_EXPLORER_URL } from '../scripts/arc-chain.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifactPath = path.join(projectRoot, 'artifacts', 'ArcPaymentReceipt.json');
const deploymentPath = path.join(projectRoot, 'deployments', 'arc-testnet.json');

function readJsonIfExists(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function loadArtifact() {
  const artifact = readJsonIfExists(artifactPath);
  if (!artifact) throw new Error('Missing artifacts/ArcPaymentReceipt.json. Run npm run compile first.');
  return artifact;
}

function loadDeployment() {
  const saved = readJsonIfExists(deploymentPath);
  if (saved?.address) return saved;
  const address = process.env.PAYMENT_CONTRACT_ADDRESS || '';
  if (!address) return null;
  return {
    chainId: ARC_CHAIN_ID,
    contract: 'ArcPaymentReceipt',
    address,
    explorer: ARC_EXPLORER_URL,
    source: 'PAYMENT_CONTRACT_ADDRESS',
  };
}

export const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });

export function getPaymentConfig() {
  return {
    chainId: ARC_CHAIN_ID,
    explorer: ARC_EXPLORER_URL,
    contract: loadDeployment(),
  };
}

export async function getContractTotals() {
  const deployment = loadDeployment();
  if (!deployment?.address) {
    return {
      configured: false,
      contractAddress: '',
      balanceWei: '0',
      balance: '0',
      totalReceivedWei: '0',
      totalReceived: '0',
    };
  }
  const artifact = loadArtifact();
  const [balance, totalReceived] = await Promise.all([
    publicClient.getBalance({ address: deployment.address }),
    publicClient.readContract({
      address: deployment.address,
      abi: artifact.abi,
      functionName: 'totalReceived',
    }),
  ]);
  return {
    configured: true,
    contractAddress: deployment.address,
    balanceWei: balance.toString(),
    balance: formatEther(balance),
    totalReceivedWei: totalReceived.toString(),
    totalReceived: formatEther(totalReceived),
  };
}

export async function confirmOrderPayment({ order, txHash }) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash || '')) {
    throw new Error('Invalid transaction hash.');
  }
  if (!isAddress(order.contractAddress)) {
    throw new Error('Order contract address is invalid.');
  }

  const artifact = loadArtifact();
  const receipt = await publicClient.getTransactionReceipt({ hash: txHash });
  if (receipt.status !== 'success') {
    throw new Error('Transaction was not successful.');
  }

  const events = parseEventLogs({
    abi: artifact.abi,
    eventName: 'PaymentReceived',
    logs: receipt.logs,
  });

  const matched = events.find((event) => {
    return event.address.toLowerCase() === order.contractAddress.toLowerCase()
      && event.args.memo === order.memo;
  });

  if (!matched) {
    throw new Error('Transaction does not contain a matching PaymentReceived event for this order.');
  }

  const amount = matched.args.amount;
  if (amount < BigInt(order.amountWei)) {
    throw new Error('Transaction amount is lower than the order amount.');
  }

  return {
    txHash,
    receiptId: matched.args.receiptId,
    payer: matched.args.payer,
    amountWei: amount.toString(),
    amount: formatEther(amount),
    blockNumber: receipt.blockNumber.toString(),
  };
}
