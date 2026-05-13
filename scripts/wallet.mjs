import 'dotenv/config';
import { createPublicClient, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_EXPLORER_URL } from './arc-chain.mjs';
import { loadPrivateKey } from './load-private-key.mjs';

const account = privateKeyToAccount(loadPrivateKey());
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });

const [chainId, blockNumber, balance] = await Promise.all([
  publicClient.getChainId(),
  publicClient.getBlockNumber(),
  publicClient.getBalance({ address: account.address }),
]);

console.log('Address: ' + account.address);
console.log('Chain ID: ' + chainId);
console.log('Latest block: ' + blockNumber);
console.log('Native USDC balance: ' + formatEther(balance));
console.log('Explorer: ' + ARC_EXPLORER_URL + '/address/' + account.address);
