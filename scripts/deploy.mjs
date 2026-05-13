import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createPublicClient, createWalletClient, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_CHAIN_ID, ARC_EXPLORER_URL } from './arc-chain.mjs';
import { loadPrivateKey } from './load-private-key.mjs';

const root = process.cwd();
const artifactPath = path.join(root, 'artifacts', 'ArcPaymentReceipt.json');
const artifact = JSON.parse(await readFile(artifactPath, 'utf8'));
const account = privateKeyToAccount(loadPrivateKey());
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http() });
const balance = await publicClient.getBalance({ address: account.address });

console.log('Deploying from ' + account.address);
console.log('Balance: ' + formatEther(balance) + ' native USDC');
if (balance === 0n) {
  throw new Error('Wallet has no native USDC on Arc Testnet. Fund it from the Arc faucet, then rerun npm run deploy.');
}

const hash = await walletClient.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode,
});
console.log('Deploy tx: ' + hash);
console.log(ARC_EXPLORER_URL + '/tx/' + hash);

const receipt = await publicClient.waitForTransactionReceipt({ hash });
const deployment = {
  chainId: ARC_CHAIN_ID,
  contract: 'ArcPaymentReceipt',
  address: receipt.contractAddress,
  deployer: account.address,
  txHash: hash,
  explorer: ARC_EXPLORER_URL,
  deployedAt: new Date().toISOString(),
};

await mkdir(path.join(root, 'deployments'), { recursive: true });
await writeFile(
  path.join(root, 'deployments', 'arc-testnet.json'),
  JSON.stringify(deployment, null, 2) + '\n'
);
await writeFile(
  path.join(root, 'web', 'src', 'deployment.json'),
  JSON.stringify(deployment, null, 2) + '\n'
);

console.log('Contract: ' + receipt.contractAddress);
console.log(ARC_EXPLORER_URL + '/address/' + receipt.contractAddress);
