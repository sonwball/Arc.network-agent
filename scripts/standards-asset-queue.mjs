import 'dotenv/config';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import solc from 'solc';
import {
  createPublicClient,
  createWalletClient,
  encodePacked,
  formatEther,
  http,
  keccak256,
  parseUnits,
  stringToBytes,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arcTestnet, ARC_CHAIN_ID, ARC_EXPLORER_URL } from './arc-chain.mjs';

const root = process.cwd();
const keyFile = getArg('--keys') || 'secrets/private-keys.txt';
const statePath = path.join(root, 'data/standards-asset-queue-state.json');
const registryPath = path.join(root, 'data/standards-asset-contracts.json');
const dailyRegistryPath = path.join(root, 'data/daily-interaction-contracts.json');
const developmentPath = path.join(root, 'data/developer-task-status.json');
const logPath = path.join(root, 'logs/standards-asset-queue.log');
const sourceDir = path.join(root, 'contracts/standards-assets');
const artifactDir = path.join(root, 'artifacts/standards-assets');
const minGapMinutes = Number(getArg('--min-gap-minutes') || '5');
const maxGapMinutes = Number(getArg('--max-gap-minutes') || '20');
const dryRun = process.argv.includes('--dry-run');
const forceDue = process.argv.includes('--force-due');
const evmVersion = getArg('--evm-version') || 'london';
const compilerVersion = normalizeCompilerVersion(solc.version());

const assetAbi = [
  { type: 'function', name: 'mintFungible', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'mintCredential', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'digest', type: 'bytes32' }], outputs: [{ name: 'tokenId', type: 'uint256' }] },
  { type: 'function', name: 'mint1155', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'id', type: 'uint256' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
];

function getArg(name) {
  const inline = process.argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
function normalizeCompilerVersion(version) {
  const clean = version.replace(/\.Emscripten\.clang$/i, '');
  return clean.startsWith('v') ? clean : `v${clean}`;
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
function nextDelayMs() { return minGapMinutes * 60_000 + crypto.randomInt(0, (maxGapMinutes - minGapMinutes) * 60_000 + 1); }
function randInt(min, max) { return min + crypto.randomInt(0, max - min + 1); }
function randHex(bytes) { return crypto.randomBytes(bytes).toString('hex'); }
function ident(prefix = '') {
  const words = ['Aster','Boreal','Cinder','Dorian','Eon','Fjord','Glyph','Harbor','Iolite','Jade','Kite','Lyra','Mistral','Nova','Onyx','Peregrine','Quartz','Rune','Sable','Tide','Umber','Vesta','Willow','Xylo','Yonder','Zephyr'];
  const pick = () => words[crypto.randomInt(words.length)];
  return `${prefix}${pick()}${pick()}${randHex(3)}`.replace(/[^a-zA-Z0-9_]/g, '');
}
function digest(label) { return keccak256(encodePacked(['string','bytes32'], [label, keccak256(stringToBytes(crypto.randomUUID()))])); }
function buildSource(contractName, tokenName, tokenSymbol) {
  return `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Independent ERC-20, ERC-721 and ERC-1155 style test asset suite for Arc testnet.
contract ${contractName} {
    string public name = "${tokenName}";
    string public symbol = "${tokenSymbol}";
    uint8 public constant decimals = 18;
    address public owner;
    uint256 public totalSupply;
    uint256 public nextTokenId;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public nftBalanceOf;
    mapping(uint256 => bytes32) public credentialDigest;
    mapping(uint256 => mapping(address => uint256)) public balanceOf1155;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event ApprovalForAll(address indexed account, address indexed operator, bool approved);
    event CredentialMinted(uint256 indexed tokenId, address indexed to, bytes32 digest);
    event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value);
    event AssetAirdrop(address indexed to, uint256 amount, bytes32 indexed memo);

    modifier onlyOwner() {
        require(msg.sender == owner, "ONLY_OWNER");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function mintFungible(address to, uint256 amount) external onlyOwner {
        require(to != address(0), "ZERO_TO");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "ALLOWANCE");
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(to != address(0), "ZERO_TO");
        require(balanceOf[from] >= amount, "BALANCE");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }

    function mintCredential(address to, bytes32 digest) external onlyOwner returns (uint256 tokenId) {
        require(to != address(0), "ZERO_TO");
        tokenId = ++nextTokenId;
        ownerOf[tokenId] = to;
        nftBalanceOf[to] += 1;
        credentialDigest[tokenId] = digest;
        emit Transfer(address(0), to, tokenId);
        emit CredentialMinted(tokenId, to, digest);
    }

    function transferCredentialFrom(address from, address to, uint256 tokenId) external {
        require(msg.sender == from || msg.sender == owner, "NOT_AUTHORIZED");
        require(ownerOf[tokenId] == from, "NOT_OWNER");
        require(to != address(0), "ZERO_TO");
        ownerOf[tokenId] = to;
        nftBalanceOf[from] -= 1;
        nftBalanceOf[to] += 1;
        emit Transfer(from, to, tokenId);
    }

    function mint1155(address to, uint256 id, uint256 amount) external onlyOwner {
        require(to != address(0), "ZERO_TO");
        balanceOf1155[id][to] += amount;
        emit TransferSingle(msg.sender, address(0), to, id, amount);
    }

    function airdropFungible(address to, uint256 amount, bytes32 memo) external onlyOwner {
        _transfer(msg.sender, to, amount);
        emit AssetAirdrop(to, amount, memo);
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == 0x80ac58cd || interfaceId == 0xd9b67a26;
    }
}
`;
}
function compile(source, fileName, contractName) {
  const standardJson = {
    language: 'Solidity',
    sources: { [fileName]: { content: source } },
    settings: { evmVersion, optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(standardJson)));
  const fatal = (output.errors || []).filter((item) => item.severity === 'error');
  if (fatal.length) throw new Error(fatal.map((item) => item.formattedMessage).join('\n'));
  const compiled = output.contracts[fileName][contractName];
  return { abi: compiled.abi, bytecode: `0x${compiled.evm.bytecode.object}`, deployedBytecode: `0x${compiled.evm.deployedBytecode.object}`, standardJson };
}
async function initializeState(keys) {
  const existing = await readJson(statePath, null);
  const registry = await readJson(registryPath, { assets: [] });
  if (existing?.tasks?.length) return existing;
  const daily = await readJson(dailyRegistryPath, { contracts: [] });
  const dev = await readJson(developmentPath, { profiles: [] });
  const dailyByIndex = new Map((daily.contracts || []).map((r) => [Number(r.index), r]));
  const profileByIndex = new Map((dev.profiles || []).map((p) => [Number(p.signerIndex) + 1, p]));
  const assetByIndex = new Map((registry.assets || []).map((a) => [Number(a.index), a]));
  const tasks = keys.map((privateKey, i) => {
    const index = i + 1;
    const account = privateKeyToAccount(privateKey);
    const dailyTarget = dailyByIndex.get(index);
    const profile = profileByIndex.get(index);
    const target = dailyTarget?.contractAddress || profile?.primaryContract || account.address;
    const existingAsset = assetByIndex.get(index);
    return {
      index,
      address: account.address,
      targetContract: target,
      targetKind: dailyTarget?.contractAddress ? 'daily-interaction-contract' : (profile?.primaryContract ? 'primary-verified-contract' : 'wallet-fallback'),
      contractName: existingAsset?.contractName || ident('ArcAsset'),
      tokenName: existingAsset?.tokenName || `Arc Test Asset ${index} ${randHex(2)}`,
      tokenSymbol: existingAsset?.tokenSymbol || `A${index}${randHex(1).toUpperCase()}`.slice(0, 8),
      contractAddress: existingAsset?.contractAddress || '',
      deployTx: existingAsset?.deployTx || '',
      nftMintTarget: randInt(1, 3),
      nftMinted: existingAsset?.nftMinted || 0,
      erc1155Minted: existingAsset?.erc1155Minted || false,
      erc20Minted: existingAsset?.erc20Minted || false,
      airdropped: existingAsset?.airdropped || false,
      completed: existingAsset?.completed || false,
      status: existingAsset?.completed ? 'done' : 'pending',
      txs: existingAsset?.txs || [],
      error: '',
    };
  });
  const state = { generatedAt: new Date().toISOString(), nextAt: new Date(Date.now() + nextDelayMs()).toISOString(), minGapMinutes, maxGapMinutes, tasks };
  await saveJson(statePath, state);
  return state;
}
async function saveRegistry(state) {
  const assets = state.tasks.map((t) => ({
    index: t.index,
    address: t.address,
    targetContract: t.targetContract,
    targetKind: t.targetKind,
    contractName: t.contractName,
    tokenName: t.tokenName,
    tokenSymbol: t.tokenSymbol,
    contractAddress: t.contractAddress,
    deployTx: t.deployTx,
    nftMintTarget: t.nftMintTarget,
    nftMinted: t.nftMinted,
    erc1155Minted: t.erc1155Minted,
    erc20Minted: t.erc20Minted,
    airdropped: t.airdropped,
    completed: t.completed,
    status: t.status,
    txs: t.txs,
  }));
  await saveJson(registryPath, { generatedAt: new Date().toISOString(), chainId: ARC_CHAIN_ID, chain: 'Arc Testnet', intervalPolicy: `${minGapMinutes}-${maxGapMinutes} minutes between queued asset transactions`, total: assets.length, completed: assets.filter((a) => a.completed).length, assets });
}
async function ensureCompiled(task) {
  await mkdir(sourceDir, { recursive: true });
  await mkdir(artifactDir, { recursive: true });
  const fileName = `${task.contractName}.sol`;
  const sourcePath = path.join(sourceDir, fileName);
  const artifactPath = path.join(artifactDir, `${task.contractName}.json`);
  const standardJsonPath = path.join(artifactDir, `${task.contractName}.standard-json.json`);
  let artifact = await readJson(artifactPath, null);
  if (!artifact) {
    const source = buildSource(task.contractName, task.tokenName, task.tokenSymbol);
    const compiled = compile(source, fileName, task.contractName);
    artifact = { contractName: task.contractName, sourcePath, artifactPath, standardJsonPath, abi: compiled.abi, bytecode: compiled.bytecode, deployedBytecode: compiled.deployedBytecode, compilerVersion, evmVersion };
    await writeFile(sourcePath, source);
    await writeFile(artifactPath, JSON.stringify(artifact, null, 2) + '\n');
    await writeFile(standardJsonPath, JSON.stringify(compiled.standardJson, null, 2) + '\n');
  }
  return artifact;
}
async function waitReceipt(publicClient, hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`tx reverted ${hash}`);
  return receipt;
}
function recordTx(task, type, hash) {
  task.txs.push({ type, hash, explorer: `${ARC_EXPLORER_URL}/tx/${hash}`, at: new Date().toISOString() });
}
async function processOne({ state, keys }) {
  const task = state.tasks.find((t) => !t.completed && t.status !== 'blocked');
  if (!task) return 'all done';
  const privateKey = keys[task.index - 1];
  if (!privateKey) throw new Error(`missing private key for ${task.index}`);
  const account = privateKeyToAccount(privateKey);
  const publicClient = createPublicClient({ chain: arcTestnet, transport: http() });
  const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http() });
  task.error = '';
  if (!task.contractAddress) {
    const artifact = await ensureCompiled(task);
    if (dryRun) return `dry-run deploy index=${task.index}`;
    const hash = await walletClient.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode });
    recordTx(task, 'deploy_asset_suite', hash);
    task.deployTx = hash;
    const receipt = await waitReceipt(publicClient, hash);
    task.contractAddress = receipt.contractAddress || '';
    if (!task.contractAddress) throw new Error('missing contract address');
    task.status = 'deployed';
    return `deployed index=${task.index} contract=${task.contractAddress}`;
  }
  if (!task.erc20Minted) {
    if (dryRun) return `dry-run mint20 index=${task.index}`;
    const amount = parseUnits(String(randInt(1000, 5000)), 18);
    const hash = await walletClient.writeContract({ address: task.contractAddress, abi: assetAbi, functionName: 'mintFungible', args: [account.address, amount] });
    recordTx(task, 'mint_erc20', hash);
    await waitReceipt(publicClient, hash);
    task.erc20Minted = true;
    return `minted erc20 index=${task.index}`;
  }
  if (task.nftMinted < task.nftMintTarget) {
    if (dryRun) return `dry-run mintNFT index=${task.index}`;
    const hash = await walletClient.writeContract({ address: task.contractAddress, abi: assetAbi, functionName: 'mintCredential', args: [account.address, digest(`nft:${task.index}:${task.nftMinted + 1}`)] });
    recordTx(task, 'mint_erc721_credential', hash);
    await waitReceipt(publicClient, hash);
    task.nftMinted += 1;
    return `minted nft index=${task.index} ${task.nftMinted}/${task.nftMintTarget}`;
  }
  if (!task.erc1155Minted) {
    if (dryRun) return `dry-run mint1155 index=${task.index}`;
    const tokenId = BigInt(randInt(10000, 999999));
    const amount = BigInt(randInt(1, 5));
    const hash = await walletClient.writeContract({ address: task.contractAddress, abi: assetAbi, functionName: 'mint1155', args: [account.address, tokenId, amount] });
    recordTx(task, 'mint_erc1155', hash);
    await waitReceipt(publicClient, hash);
    task.erc1155Minted = true;
    task.erc1155TokenId = tokenId.toString();
    return `minted erc1155 index=${task.index}`;
  }
  if (!task.airdropped) {
    if (dryRun) return `dry-run airdrop index=${task.index}`;
    const amount = parseUnits(String(randInt(10, 50)), 18);
    const hash = await walletClient.writeContract({ address: task.contractAddress, abi: assetAbi, functionName: 'transfer', args: [task.targetContract, amount] });
    recordTx(task, 'airdrop_erc20_to_own_contract', hash);
    await waitReceipt(publicClient, hash);
    task.airdropped = true;
    task.airdropTarget = task.targetContract;
    return `airdropped erc20 index=${task.index} target=${task.targetContract}`;
  }
  task.completed = true;
  task.status = 'done';
  return `completed index=${task.index}`;
}

const keys = parsePrivateKeys(await readFile(path.join(root, keyFile), 'utf8'));
let state = await initializeState(keys);
await saveRegistry(state);
const now = Date.now();
if (!forceDue && state.nextAt && new Date(state.nextAt).getTime() > now) {
  await log(`not due nextAt=${state.nextAt} completed=${state.tasks.filter((t) => t.completed).length}/${state.tasks.length}`);
  process.exit(0);
}
try {
  const result = await processOne({ state, keys });
  await log(result);
} catch (error) {
  const task = state.tasks.find((t) => !t.completed && t.status !== 'blocked');
  if (task) {
    task.error = error.shortMessage || error.message || 'failed';
    task.status = 'pending';
    await log(`failed index=${task.index} error=${task.error}`);
  } else {
    await log(`failed error=${error.shortMessage || error.message || 'failed'}`);
  }
}
state.nextAt = new Date(Date.now() + nextDelayMs()).toISOString();
state.updatedAt = new Date().toISOString();
await saveJson(statePath, state);
await saveRegistry(state);
await log(`nextAt=${state.nextAt}`);
