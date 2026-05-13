import 'dotenv/config';
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { createPublicClient, http, parseEventLogs } from 'viem';
import { arcTestnet } from './arc-chain.mjs';

const root = process.cwd();
const registryPath = path.join(root, 'data/daily-interaction-contracts.json');
const outPath = path.join(root, 'data/daily-interaction-event-snapshot.json');
const logPath = path.join(root, 'logs/daily-interaction-events.log');
const lookback = BigInt(Number(process.argv.find(a=>a.startsWith('--lookback='))?.split('=')[1] || '120000'));
const abi = [
  { type: 'event', name: 'InteractionRecorded', anonymous: false, inputs: [{ indexed: true, name: 'marker', type: 'bytes32' }, { indexed: false, name: 'value', type: 'uint256' }, { indexed: false, name: 'count', type: 'uint256' }, { indexed: false, name: 'digest', type: 'bytes32' }] },
  { type: 'event', name: 'CredentialMinted', anonymous: false, inputs: [{ indexed: true, name: 'tokenId', type: 'uint256' }, { indexed: true, name: 'owner', type: 'address' }, { indexed: false, name: 'digest', type: 'bytes32' }] },
  { type: 'event', name: 'Transfer', anonymous: false, inputs: [{ indexed: true, name: 'from', type: 'address' }, { indexed: true, name: 'to', type: 'address' }, { indexed: true, name: 'tokenId', type: 'uint256' }] },
  { type: 'event', name: 'OrderCreated', anonymous: false, inputs: [{ indexed: true, name: 'orderId', type: 'bytes32' }, { indexed: false, name: 'amount', type: 'uint256' }, { indexed: false, name: 'memo', type: 'bytes32' }] },
  { type: 'event', name: 'OrderSettled', anonymous: false, inputs: [{ indexed: true, name: 'orderId', type: 'bytes32' }, { indexed: false, name: 'status', type: 'uint8' }, { indexed: false, name: 'memo', type: 'bytes32' }] },
];
async function log(line) { await mkdir(path.dirname(logPath), { recursive: true }); await appendFile(logPath, `${new Date().toISOString()} ${line}\n`); console.log(line); }
function stringifyBigInt(key, value) { return typeof value === 'bigint' ? value.toString() : value; }
const registry = JSON.parse(await readFile(registryPath, 'utf8'));
const active = (registry.contracts || []).filter((row) => row.status === 'active' && row.contractAddress);
const client = createPublicClient({ chain: arcTestnet, transport: http() });
const latest = await client.getBlockNumber();
const fromBlock = latest > lookback ? latest - lookback : 0n;
const snapshot = { generatedAt: new Date().toISOString(), latestBlock: latest.toString(), fromBlock: fromBlock.toString(), contracts: [] };
for (const item of active) {
  try {
    const logs = await client.getLogs({ address: item.contractAddress, fromBlock, toBlock: latest });
    const parsed = parseEventLogs({ abi, logs, strict: false }).map((event) => ({
      blockNumber: event.blockNumber?.toString(),
      transactionHash: event.transactionHash,
      eventName: event.eventName,
      args: event.args,
    }));
    snapshot.contracts.push({ index: item.index, contractName: item.contractName, contractAddress: item.contractAddress, eventCount: parsed.length, events: parsed });
  } catch (error) {
    snapshot.contracts.push({ index: item.index, contractName: item.contractName, contractAddress: item.contractAddress, eventCount: 0, error: error.shortMessage || error.message || 'failed', events: [] });
  }
}
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(snapshot, stringifyBigInt, 2) + '\n');
await log(`snapshot active=${active.length} events=${snapshot.contracts.reduce((n, c) => n + c.eventCount, 0)} latest=${latest}`);
