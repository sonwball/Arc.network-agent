import 'dotenv/config';
import { AppKit } from '@circle-fin/app-kit';

const kit = new AppKit();
const operations = ['bridge', 'swap', 'unifiedBalance'];

console.log('Circle key status:');
console.log(`CIRCLE_KIT_KEY: ${process.env.CIRCLE_KIT_KEY ? 'configured' : 'missing'}`);
console.log(`CIRCLE_API_KEY: ${process.env.CIRCLE_API_KEY ? 'configured' : 'missing'}`);
console.log(`CIRCLE_ENTITY_SECRET: ${process.env.CIRCLE_ENTITY_SECRET ? 'configured' : 'missing'}`);

for (const operation of operations) {
  const chains = kit.getSupportedChains(operation);
  console.log(`${operation}: ${chains.map((chain) => chain.name).join(', ')}`);
}
