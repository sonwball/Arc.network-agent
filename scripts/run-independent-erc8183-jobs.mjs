import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodePacked,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseUnits,
  stringToBytes,
  zeroAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_CHAIN_ID, ARC_EXPLORER_URL } from './arc-chain.mjs';

const root = process.cwd();
const keyFile = getArg('--keys') || 'secrets/private-keys.txt';
const out = getArg('--out') || `erc8183-independent-jobs-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const only = parseOnly(getArg('--only'));
const dryRun = process.argv.includes('--dry-run');
const skipPending = getArg('--skip-pending') !== 'false';
const minDelay = Number(getArg('--min-delay') || '5');
const maxDelay = Number(getArg('--max-delay') || '15');
const budget = parseUnits(getArg('--budget') || '5', 6);
const jobAddress = getArg('--job') || '0x0747EEf0706327138c69792bF28Cd525089e4583';
const usdcAddress = getArg('--usdc') || '0x3600000000000000000000000000000000000000';

const jobAbi = [
  { type: 'function', name: 'createJob', stateMutability: 'nonpayable', inputs: [
    { name: 'provider', type: 'address' },
    { name: 'evaluator', type: 'address' },
    { name: 'expiredAt', type: 'uint256' },
    { name: 'description', type: 'string' },
    { name: 'hook', type: 'address' },
  ], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'setBudget', stateMutability: 'nonpayable', inputs: [
    { name: 'jobId', type: 'uint256' },
    { name: 'amount', type: 'uint256' },
    { name: 'optParams', type: 'bytes' },
  ], outputs: [] },
  { type: 'function', name: 'fund', stateMutability: 'nonpayable', inputs: [
    { name: 'jobId', type: 'uint256' },
    { name: 'optParams', type: 'bytes' },
  ], outputs: [] },
  { type: 'function', name: 'submit', stateMutability: 'nonpayable', inputs: [
    { name: 'jobId', type: 'uint256' },
    { name: 'deliverable', type: 'bytes32' },
    { name: 'optParams', type: 'bytes' },
  ], outputs: [] },
  { type: 'function', name: 'complete', stateMutability: 'nonpayable', inputs: [
    { name: 'jobId', type: 'uint256' },
    { name: 'reason', type: 'bytes32' },
    { name: 'optParams', type: 'bytes' },
  ], outputs: [] },
  { type: 'function', name: 'getJob', stateMutability: 'view', inputs: [{ name: 'jobId', type: 'uint256' }], outputs: [{ type: 'tuple', components: [
    { name: 'id', type: 'uint256' },
    { name: 'client', type: 'address' },
    { name: 'provider', type: 'address' },
    { name: 'evaluator', type: 'address' },
    { name: 'description', type: 'string' },
    { name: 'budget', type: 'uint256' },
    { name: 'expiredAt', type: 'uint256' },
    { name: 'status', type: 'uint8' },
    { name: 'hook', type: 'address' },
  ] }] },
  { type: 'event', name: 'JobCreated', anonymous: false, inputs: [
    { indexed: true, name: 'jobId', type: 'uint256' },
    { indexed: true, name: 'client', type: 'address' },
    { indexed: true, name: 'provider', type: 'address' },
    { indexed: false, name: 'evaluator', type: 'address' },
    { indexed: false, name: 'expiredAt', type: 'uint256' },
    { indexed: false, name: 'hook', type: 'address' },
  ] },
];
const erc20Abi = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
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
    if (/^0x[0-9a-f]{64}$/.test(norm) && !seen.has(norm)) {
      seen.add(norm);
      keys.push(privateKey);
    }
  }
  return keys;
}
function words() {
  const a = ['Aster','Boreal','Cinder','Dorian','Eon','Fjord','Glyph','Harbor','Iolite','Jade','Kite','Lyra','Mistral','Nova','Onyx','Peregrine','Quartz','Rune','Sable','Tide','Umber','Vesta','Willow','Xylo','Yonder','Zephyr'];
  const b = ['Audit','Routing','Settlement','Inference','Index','Relay','Review','Dispatch','Compute','Archive','Resolve','Observe','Verify','Ledger','Signal','Escrow'];
  return `${a[crypto.randomInt(a.length)]}${b[crypto.randomInt(b.length)]}-${crypto.randomBytes(4).toString('hex')}`;
}
function randomDelayMs() {
  return minDelay * 1000 + crypto.randomInt(0, Math.max(0, (maxDelay - minDelay) * 1000) + 1);
}
function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function save(outputPath, payload) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(payload, null, 2) + '\n');
  const headers = ['index','jobId','status','budgetUSDC','createTx','setBudgetTx','approveTx','fundTx','submitTx','completeTx','explorerJob','error'];
  const esc = (value) => `"${String(value ?? '').replaceAll('"','""')}"`;
  const csv = [headers.join(','), ...payload.results.map((row) => headers.map((h) => esc(row[h])).join(','))].join('\n') + '\n';
  await writeFile(outputPath.replace(/\.json$/, '.csv'), csv);
}
async function waitStep(publicClient, hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`transaction reverted: ${hash}`);
  return receipt;
}
function parseJobId(receipt) {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== jobAddress.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: jobAbi, data: log.data, topics: log.topics });
      if (decoded.eventName === 'JobCreated') return decoded.args.jobId.toString();
    } catch {}
  }
  return '';
}

const keys = parsePrivateKeys(await readFile(path.join(root, keyFile), 'utf8'));
const selected = keys.map((privateKey, i) => ({ index: i + 1, privateKey, account: privateKeyToAccount(privateKey) }))
  .filter((item) => !only || only.has(String(item.index)) || only.has(item.account.address) || only.has(item.account.address.toLowerCase()));
const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
const outputPath = path.join(root, 'deployments', `${out}.json`);
const payload = {
  chainId: ARC_CHAIN_ID,
  chain: 'Arc Testnet',
  standard: 'ERC-8183',
  mode: 'self-contained independent job per wallet',
  jobAddress,
  usdcAddress,
  budgetUSDC: formatUnits(budget, 6),
  dryRun,
  createdAt: new Date().toISOString(),
  results: [],
};

console.log(`job ${jobAddress}`);
console.log(`usdc ${usdcAddress}`);
console.log(`selected ${selected.length}`);
for (const item of selected) {
  const [nativeBalance, usdcBalance, nonceLatest, noncePending] = await Promise.all([
    publicClient.getBalance({ address: item.account.address }),
    publicClient.readContract({ address: usdcAddress, abi: erc20Abi, functionName: 'balanceOf', args: [item.account.address] }),
    publicClient.getTransactionCount({ address: item.account.address, blockTag: 'latest' }),
    publicClient.getTransactionCount({ address: item.account.address, blockTag: 'pending' }),
  ]);
  const row = {
    index: item.index,
    jobId: '',
    status: dryRun ? 'dry-run' : 'pending',
    budgetUSDC: formatUnits(budget, 6),
    nativeBefore: formatEther(nativeBalance),
    usdcBefore: formatUnits(usdcBalance, 6),
    nonceLatest,
    noncePending,
    createTx: '',
    setBudgetTx: '',
    approveTx: '',
    fundTx: '',
    submitTx: '',
    completeTx: '',
    explorerJob: '',
    error: '',
  };
  console.log(`${item.index}: native=${row.nativeBefore} usdc=${row.usdcBefore} nonce=${nonceLatest}/${noncePending}`);
  if (nativeBalance === 0n) {
    row.status = 'skipped-no-native-gas';
    row.error = 'no native gas';
    payload.results.push(row); await save(outputPath, payload); continue;
  }
  if (usdcBalance < budget) {
    row.status = 'skipped-low-usdc';
    row.error = `need ${formatUnits(budget, 6)} USDC`;
    payload.results.push(row); await save(outputPath, payload); continue;
  }
  if (skipPending && noncePending > nonceLatest) {
    row.status = 'skipped-pending-nonce';
    row.error = `pending nonce ${nonceLatest}/${noncePending}`;
    payload.results.push(row); await save(outputPath, payload); continue;
  }
  if (!dryRun) {
    try {
      const walletClient = createWalletClient({ account: item.account, chain: arcTestnet, transport: http() });
      const description = `Arc ERC-8183 ${words()} independent job`;
      const expiredAt = BigInt(Math.floor(Date.now() / 1000) + 86400 + crypto.randomInt(3600));
      const createTx = await walletClient.writeContract({ address: jobAddress, abi: jobAbi, functionName: 'createJob', args: [item.account.address, item.account.address, expiredAt, description, zeroAddress] });
      row.createTx = createTx;
      console.log(`${item.index}: create=${createTx}`);
      const createReceipt = await waitStep(publicClient, createTx);
      row.jobId = parseJobId(createReceipt);
      if (!row.jobId) throw new Error('JobCreated event not found');
      row.explorerJob = `${ARC_EXPLORER_URL}/address/${jobAddress}?tab=contract`;
      console.log(`${item.index}: jobId=${row.jobId}`);

      const setBudgetTx = await walletClient.writeContract({ address: jobAddress, abi: jobAbi, functionName: 'setBudget', args: [BigInt(row.jobId), budget, '0x'] });
      row.setBudgetTx = setBudgetTx;
      console.log(`${item.index}: setBudget=${setBudgetTx}`);
      await waitStep(publicClient, setBudgetTx);

      const allowance = await publicClient.readContract({ address: usdcAddress, abi: erc20Abi, functionName: 'allowance', args: [item.account.address, jobAddress] });
      if (allowance < budget) {
        const approveTx = await walletClient.writeContract({ address: usdcAddress, abi: erc20Abi, functionName: 'approve', args: [jobAddress, budget] });
        row.approveTx = approveTx;
        console.log(`${item.index}: approve=${approveTx}`);
        await waitStep(publicClient, approveTx);
      } else {
        row.approveTx = 'existing-allowance';
        console.log(`${item.index}: approve=existing-allowance`);
      }

      const fundTx = await walletClient.writeContract({ address: jobAddress, abi: jobAbi, functionName: 'fund', args: [BigInt(row.jobId), '0x'] });
      row.fundTx = fundTx;
      console.log(`${item.index}: fund=${fundTx}`);
      await waitStep(publicClient, fundTx);

      const deliverable = keccak256(encodePacked(['string','bytes32'], [`deliverable:${description}`, keccak256(stringToBytes(crypto.randomUUID()))]));
      const submitTx = await walletClient.writeContract({ address: jobAddress, abi: jobAbi, functionName: 'submit', args: [BigInt(row.jobId), deliverable, '0x'] });
      row.submitTx = submitTx;
      console.log(`${item.index}: submit=${submitTx}`);
      await waitStep(publicClient, submitTx);

      const reason = keccak256(encodePacked(['string','bytes32'], ['completed', keccak256(stringToBytes(crypto.randomUUID()))]));
      const completeTx = await walletClient.writeContract({ address: jobAddress, abi: jobAbi, functionName: 'complete', args: [BigInt(row.jobId), reason, '0x'] });
      row.completeTx = completeTx;
      console.log(`${item.index}: complete=${completeTx}`);
      await waitStep(publicClient, completeTx);

      const finalJob = await publicClient.readContract({ address: jobAddress, abi: jobAbi, functionName: 'getJob', args: [BigInt(row.jobId)] });
      row.finalStatusCode = Number(finalJob.status ?? finalJob[7]);
      row.status = row.finalStatusCode === 3 ? 'success' : `completed-status-${row.finalStatusCode}`;
      console.log(`${item.index}: final=${row.status}`);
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
