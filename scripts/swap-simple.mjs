import 'dotenv/config';
import { AppKit } from '@circle-fin/app-kit';
import { ArcTestnet } from '@circle-fin/app-kit/chains';
import { createViemAdapterFromPrivateKey } from '@circle-fin/adapter-viem-v2';
import { loadPrivateKey } from './load-private-key.mjs';

const tokenIn = (process.argv[2] || 'NATIVE').toUpperCase();
const tokenOut = (process.argv[3] || 'EURC').toUpperCase();
const amountIn = process.argv[4] || '0.000001';
const execute = process.argv.includes('--execute');

function getKitKey() {
  const raw = process.env.CIRCLE_KIT_KEY?.trim();
  if (!raw) {
    throw new Error('Missing CIRCLE_KIT_KEY in .env');
  }
  return raw.startsWith('KIT_KEY:') ? raw : `KIT_KEY:${raw}`;
}

const adapter = createViemAdapterFromPrivateKey({
  privateKey: loadPrivateKey(),
  capabilities: {
    addressContext: 'user-controlled',
    supportedChains: [ArcTestnet],
  },
});
const kit = new AppKit();
const params = {
  from: { adapter, chain: ArcTestnet.chain },
  tokenIn,
  tokenOut,
  amountIn,
  config: {
    kitKey: getKitKey(),
    slippageBps: 300,
  },
};

console.log(`Arc Testnet swap: ${amountIn} ${tokenIn} -> ${tokenOut}`);

let estimate;
try {
  estimate = await kit.estimateSwap(params);
  console.log('Estimate:');
  console.log(JSON.stringify(estimate, null, 2));
} catch (error) {
  console.error(error.shortMessage || error.message);
  if (error.cause?.trace?.responseBody) {
    console.error(JSON.stringify(error.cause.trace.responseBody, null, 2));
  }
  process.exit(1);
}

if (!execute) {
  console.log('Dry run only. Add --execute to submit the swap transaction.');
  process.exit(0);
}

try {
  const result = await kit.swap(params);
  console.log('Swap result:');
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.shortMessage || error.message);
  const details = error.cause?.trace?.rawError?.details
    || error.cause?.trace?.rawError?.cause?.details
    || error.cause?.trace?.responseBody?.message;
  if (details) console.error(`Details: ${details}`);
  process.exit(1);
}
