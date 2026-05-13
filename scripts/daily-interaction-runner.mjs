import 'dotenv/config';
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPublicClient, createWalletClient, encodePacked, http, keccak256, stringToBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_CHAIN_ID, ARC_EXPLORER_URL } from './arc-chain.mjs';

const root = process.cwd();
const registryPath = path.join(root, 'data/daily-interaction-contracts.json');
const statePath = path.join(root, 'data/daily-interaction-scheduler-state.json');
const logPath = path.join(root, 'logs/daily-interaction-runner.log');
const keyFile = getArg('--keys') || 'secrets/private-keys.txt';
const maxActions = Number(getArg('--max-actions') || '1');
const dryRun = process.argv.includes('--dry-run');
const timezone = getArg('--timezone') || 'Asia/Shanghai';
const minWalletGapMinutes = Number(getArg('--min-wallet-gap-minutes') || '5');
const maxWalletGapMinutes = Number(getArg('--max-wallet-gap-minutes') || '20');
const maxLateMinutes = Number(getArg('--max-late-minutes') || '180');

const abi = [
  { type: 'function', name: 'touch', stateMutability: 'nonpayable', inputs: [{ name: 'marker', type: 'bytes32' }, { name: 'value', type: 'uint256' }], outputs: [{ name: 'digest', type: 'bytes32' }] },
  { type: 'function', name: 'mintCredential', stateMutability: 'nonpayable', inputs: [{ name: 'digest', type: 'bytes32' }], outputs: [{ name: 'tokenId', type: 'uint256' }] },
  { type: 'function', name: 'transferCredential', stateMutability: 'nonpayable', inputs: [{ name: 'tokenId', type: 'uint256' }, { name: 'to', type: 'address' }], outputs: [] },
  { type: 'function', name: 'createOrder', stateMutability: 'nonpayable', inputs: [{ name: 'orderId', type: 'bytes32' }, { name: 'amount', type: 'uint256' }, { name: 'memo', type: 'bytes32' }], outputs: [] },
  { type: 'function', name: 'settleOrder', stateMutability: 'nonpayable', inputs: [{ name: 'orderId', type: 'bytes32' }, { name: 'status', type: 'uint8' }, { name: 'memo', type: 'bytes32' }], outputs: [] },
  { type: 'function', name: 'readSummary', stateMutability: 'view', inputs: [], outputs: [{ name: 'interactions', type: 'uint256' }, { name: 'credentials', type: 'uint256' }, { name: 'ordersTotal', type: 'uint256' }, { name: 'profileDigest', type: 'bytes32' }] },
];
function getArg(name) {
  const inline = process.argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
function parsePrivateKeys(raw) {
  const matches = [...raw.matchAll(/(?:0x)?[a-fA-F0-9]{64}/g)];
  const seen = new Set();
  const keys = [];
  for (const match of matches) {
    const privateKey = match[0].startsWith('0x') ? match[0] : `0x${match[0]}`;
    const norm = privateKey.toLowerCase();
    if (/^0x[0-9a-f]{64}$/.test(norm) && !seen.has(norm)) { seen.add(norm); keys.push(privateKey); }
  }
  return keys;
}
async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}
async function saveJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2) + '\n');
}
async function log(line) {
  await mkdir(path.dirname(logPath), { recursive: true });
  await appendFile(logPath, `${new Date().toISOString()} ${line}\n`);
  console.log(line);
}
function localDayKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}
function localMidnightUtcMs(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  // Asia/Shanghai is UTC+8 and has no daylight saving; keep the timezone explicit in metadata.
  return Date.UTC(y, m - 1, d, -8, 0, 0, 0);
}
function randInt(min, max) { return min + crypto.randomInt(0, max - min + 1); }
function digest(label) { return keccak256(encodePacked(['string','bytes32'], [label, keccak256(stringToBytes(crypto.randomUUID()))])); }
function makeSchedule(dayKey, activeContracts) {
  const dayStart = localMidnightUtcMs(dayKey);
  const now = Date.now();
  const currentMinute = Math.max(0, Math.floor((now - dayStart) / 60_000));
  const firstAllowedMinute = Math.min(24 * 60 - 60, Math.max(15, currentMinute + randInt(minWalletGapMinutes, maxWalletGapMinutes)));
  const usedMinutes = new Set();
  const actions = [];
  const typePool = ['touch', 'mintCredential', 'createOrder', 'settleOrder', 'transferCredential'];
  for (const item of activeContracts) {
    const count = randInt(1, 3);
    const latestStart = Math.max(firstAllowedMinute, 24 * 60 - 90);
    let minute = randInt(firstAllowedMinute, latestStart);
    for (let n = 0; n < count; n += 1) {
      if (n > 0) minute += randInt(minWalletGapMinutes, maxWalletGapMinutes);
      if (minute >= 24 * 60) minute = 24 * 60 - randInt(5, 25);
      let adjusted = minute;
      for (let guard = 0; usedMinutes.has(adjusted) && guard < 20; guard += 1) adjusted = Math.min(24 * 60 - 1, adjusted + 1);
      usedMinutes.add(adjusted);
      const type = typePool[(item.index + n + randInt(0, typePool.length - 1)) % typePool.length];
      actions.push({
        id: `${dayKey}-${item.index}-${n + 1}-${crypto.randomBytes(3).toString('hex')}`,
        index: item.index,
        contractAddress: item.contractAddress,
        contractName: item.contractName,
        actionNo: n + 1,
        type,
        dueAt: new Date(dayStart + adjusted * 60_000 + randInt(0, 50) * 1000).toISOString(),
        status: 'pending',
        txHash: '',
        error: '',
      });
    }
  }
  actions.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  return actions;
}
async function ensureSchedule(state, registry) {
  const dayKey = localDayKey();
  if (state.dayKey === dayKey && Array.isArray(state.actions)) return state;
  const activeContracts = (registry.contracts || []).filter((row) => row.status === 'active' && row.contractAddress);
  state.dayKey = dayKey;
  state.timezone = timezone;
  state.intervalPolicy = `Each wallet action gap: ${minWalletGapMinutes}-${maxWalletGapMinutes} minutes`;
  state.actions = makeSchedule(dayKey, activeContracts);
  state.history = state.history || [];
  state.generatedAt = new Date().toISOString();
  await saveJson(statePath, state);
  await log(`generated schedule day=${dayKey} active=${activeContracts.length} actions=${state.actions.length}`);
  return state;
}
async function executeAction({ action, account, publicClient, walletClient }) {
  const address = action.contractAddress;
  if (action.type === 'touch') {
    return await walletClient.writeContract({ address, abi, functionName: 'touch', args: [digest(`touch:${action.id}`), BigInt(randInt(1, 1_000_000))] });
  }
  if (action.type === 'mintCredential') {
    return await walletClient.writeContract({ address, abi, functionName: 'mintCredential', args: [digest(`credential:${action.id}`)] });
  }
  if (action.type === 'createOrder') {
    const orderId = digest(`order:${action.id}`);
    action.orderId = orderId;
    return await walletClient.writeContract({ address, abi, functionName: 'createOrder', args: [orderId, BigInt(randInt(1000, 9000000)), digest(`memo:${action.id}`)] });
  }
  if (action.type === 'settleOrder') {
    const orderId = digest(`order-settle:${action.id}`);
    action.orderId = orderId;
    const createTx = await walletClient.writeContract({ address, abi, functionName: 'createOrder', args: [orderId, BigInt(randInt(1000, 9000000)), digest(`memo:create:${action.id}`)] });
    await publicClient.waitForTransactionReceipt({ hash: createTx, timeout: 180_000 });
    action.preTxHash = createTx;
    return await walletClient.writeContract({ address, abi, functionName: 'settleOrder', args: [orderId, randInt(2, 4), digest(`memo:settle:${action.id}`)] });
  }
  if (action.type === 'transferCredential') {
    const summary = await publicClient.readContract({ address, abi, functionName: 'readSummary', args: [] });
    const credentials = summary.credentials ?? summary[1];
    if (credentials === 0n) {
      action.type = 'mintCredential';
      return await walletClient.writeContract({ address, abi, functionName: 'mintCredential', args: [digest(`credential-before-transfer:${action.id}`)] });
    }
    const tokenId = BigInt(randInt(1, Number(credentials)));
    action.tokenId = tokenId.toString();
    return await walletClient.writeContract({ address, abi, functionName: 'transferCredential', args: [tokenId, account.address] });
  }
  throw new Error(`unknown action type: ${action.type}`);
}
const registry = await readJson(registryPath, null);
if (!registry) throw new Error(`missing registry: ${registryPath}`);
let state = await readJson(statePath, { history: [] });
state = await ensureSchedule(state, registry);
const keys = parsePrivateKeys(await readFile(path.join(root, keyFile), 'utf8'));
const now = Date.now();
const due = state.actions.filter((a) => a.status === 'pending' && new Date(a.dueAt).getTime() <= now && now - new Date(a.dueAt).getTime() <= maxLateMinutes * 60_000).slice(0, maxActions);
const stale = state.actions.filter((a) => a.status === 'pending' && now - new Date(a.dueAt).getTime() > maxLateMinutes * 60_000);
for (const action of stale) {
  action.status = 'missed';
  action.error = `missed by more than ${maxLateMinutes} minutes`;
}
if (!due.length) {
  await saveJson(statePath, state);
  await log(`no due actions pending=${state.actions.filter((a) => a.status === 'pending').length}`);
  process.exit(0);
}
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
for (const action of due) {
  try {
    const privateKey = keys[action.index - 1];
    if (!privateKey) throw new Error(`missing key for index ${action.index}`);
    const account = privateKeyToAccount(privateKey);
    const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http() });
    if (dryRun) {
      action.status = 'dry-run';
      action.txHash = '';
      await log(`dry-run index=${action.index} type=${action.type} due=${action.dueAt}`);
    } else {
      const txHash = await executeAction({ action, account, publicClient, walletClient });
      action.txHash = txHash;
      action.explorer = `${ARC_EXPLORER_URL}/tx/${txHash}`;
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 180_000 });
      action.status = receipt.status === 'success' ? 'success' : receipt.status;
      action.blockNumber = receipt.blockNumber.toString();
      await log(`success index=${action.index} type=${action.type} tx=${txHash}`);
    }
  } catch (error) {
    action.status = 'failed';
    action.error = error.shortMessage || error.message || 'failed';
    await log(`failed index=${action.index} type=${action.type} error=${action.error}`);
  }
  state.history.push({ ...action, recordedAt: new Date().toISOString(), chainId: ARC_CHAIN_ID });
}
await saveJson(statePath, state);
