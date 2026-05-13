import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPublicClient, createWalletClient, decodeEventLog, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_CHAIN_ID, ARC_EXPLORER_URL } from './arc-chain.mjs';

const root = process.cwd();
const keyFile = getArg('--keys') || 'secrets/private-keys.txt';
const out = getArg('--out') || `erc8004-agents-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const only = parseOnly(getArg('--only'));
const dryRun = process.argv.includes('--dry-run');
const minDelay = Number(getArg('--min-delay') || '8');
const maxDelay = Number(getArg('--max-delay') || '20');
const registryAddress = getArg('--registry') || '0x8004A818BFB912233c491871b3d84c89A494BD9e';

const registryAbi = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable', inputs: [{ name: 'metadataURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  { type: 'event', name: 'Transfer', anonymous: false, inputs: [
    { indexed: true, name: 'from', type: 'address' },
    { indexed: true, name: 'to', type: 'address' },
    { indexed: true, name: 'tokenId', type: 'uint256' },
  ] },
];

function getArg(name) {
  const inline = process.argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function parseOnly(raw) {
  if (!raw) return null;
  return new Set(raw.split(',').map((item) => item.trim()).filter(Boolean));
}

function parsePrivateKeys(raw) {
  const matches = [...raw.matchAll(/(?:0x)?[a-fA-F0-9]{64}/g)];
  const seen = new Set();
  const keys = [];
  for (const match of matches) {
    const privateKey = match[0].startsWith('0x') ? match[0] : `0x${match[0]}`;
    const norm = privateKey.toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(norm) || seen.has(norm)) continue;
    seen.add(norm);
    keys.push(privateKey);
  }
  return keys;
}

function words() {
  const a = ['Atlas','Cipher','Delta','Echo','Flux','Helix','Ion','Juno','Keystone','Lumen','Matrix','Nimbus','Oracle','Pulse','Quanta','Relay','Signal','Vector','Zenith'];
  const b = ['Solver','Planner','Scout','Router','Keeper','Auditor','Miner','Indexer','Broker','Oracle','Worker','Pilot','Sentinel','Coordinator','Executor'];
  return `${a[crypto.randomInt(a.length)]}${b[crypto.randomInt(b.length)]}${crypto.randomBytes(3).toString('hex')}`;
}

function capabilitySet() {
  const pool = ['arc-testnet-read', 'event-monitoring', 'settlement-routing', 'job-evaluation', 'payment-intent', 'contract-audit', 'cctp-observer', 'usdc-accounting', 'agent-discovery', 'webhook-relay'];
  const count = 3 + crypto.randomInt(3);
  const chosen = new Set();
  while (chosen.size < count) chosen.add(pool[crypto.randomInt(pool.length)]);
  return [...chosen];
}

function makeMetadata() {
  const name = words();
  const metadata = {
    name,
    description: `${words()} autonomous Arc testnet agent profile`,
    version: `0.${crypto.randomInt(10, 99)}.${crypto.randomInt(100, 999)}`,
    capabilities: capabilitySet(),
    endpoints: [],
    tags: ['arc-testnet', 'erc-8004', crypto.randomBytes(2).toString('hex')],
    nonce: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(metadata)).toString('base64url');
  return { name, metadata, metadataURI: `data:application/json;base64,${encoded}` };
}

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function randomDelayMs() { return minDelay * 1000 + crypto.randomInt(0, (maxDelay - minDelay) * 1000 + 1); }

async function save(outputPath, payload) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(payload, null, 2) + '\n');
  const headers = ['index','agentName','agentId','txHash','status','explorer','error'];
  const esc = (value) => `"${String(value ?? '').replaceAll('"','""')}"`;
  await writeFile(outputPath.replace(/\.json$/, '.csv'), [headers.join(','), ...payload.results.map((row) => headers.map((h) => esc(row[h])).join(','))].join('\n') + '\n');
}

const keys = parsePrivateKeys(await readFile(path.join(root, keyFile), 'utf8'));
const selected = keys.map((privateKey, i) => ({ index: i + 1, privateKey, account: privateKeyToAccount(privateKey) }))
  .filter((item) => !only || only.has(String(item.index)) || only.has(item.account.address) || only.has(item.account.address.toLowerCase()));
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
const outputPath = path.join(root, 'deployments', `${out}.json`);
const payload = {
  chainId: ARC_CHAIN_ID,
  chain: 'Arc Testnet',
  standard: 'ERC-8004',
  registryAddress,
  privacyNote: 'Metadata is unique per wallet and does not include wallet addresses, external labels, or shared external URLs.',
  dryRun,
  createdAt: new Date().toISOString(),
  results: [],
};

console.log(`registry ${registryAddress}`);
console.log(`selected ${selected.length}`);
for (const item of selected) {
  const balance = await publicClient.getBalance({ address: item.account.address });
  const { name, metadata, metadataURI } = makeMetadata();
  const row = {
    index: item.index,
    agentName: name,
    metadata,
    metadataURI,
    balanceBefore: formatEther(balance),
    agentId: '',
    txHash: '',
    status: dryRun ? 'dry-run' : 'pending',
    explorer: '',
    error: '',
  };
  console.log(`${item.index}: balance=${row.balanceBefore} agent=${name}`);
  if (balance === 0n) {
    row.status = 'skipped-no-balance';
    row.error = 'no Arc Testnet native USDC';
    payload.results.push(row);
    await save(outputPath, payload);
    continue;
  }
  if (!dryRun) {
    try {
      const walletClient = createWalletClient({ account: item.account, chain: arcTestnet, transport: http() });
      const hash = await walletClient.writeContract({ address: registryAddress, abi: registryAbi, functionName: 'register', args: [metadataURI] });
      row.txHash = hash;
      row.explorer = `${ARC_EXPLORER_URL}/tx/${hash}`;
      console.log(`${item.index}: tx=${hash}`);
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      row.status = receipt.status;
      for (const log of receipt.logs) {
        try {
          const decoded = decodeEventLog({ abi: registryAbi, data: log.data, topics: log.topics });
          if (decoded.eventName === 'Transfer' && decoded.args.to?.toLowerCase() === item.account.address.toLowerCase()) {
            row.agentId = decoded.args.tokenId.toString();
          }
        } catch {}
      }
      console.log(`${item.index}: confirmed=${receipt.status} agentId=${row.agentId || 'unknown'}`);
    } catch (error) {
      row.status = 'failed';
      row.error = error.shortMessage || error.message || 'failed';
      console.log(`${item.index}: failed=${row.error}`);
    }
  }
  payload.results.push(row);
  await save(outputPath, payload);
  if (!dryRun) {
    const waitMs = randomDelayMs();
    console.log(`${item.index}: delay_seconds=${Math.round(waitMs / 1000)}`);
    await delay(waitMs);
  }
}

await save(outputPath, payload);
console.log(`saved ${outputPath}`);
console.log(`summary success=${payload.results.filter((row) => row.status === 'success').length} failed=${payload.results.filter((row) => row.status === 'failed').length} skipped=${payload.results.filter((row) => String(row.status).startsWith('skipped')).length}`);
