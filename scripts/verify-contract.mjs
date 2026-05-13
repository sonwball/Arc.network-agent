import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import solc from 'solc';
import { ARC_EXPLORER_URL } from './arc-chain.mjs';

const root = process.cwd();
const contractName = 'ArcPaymentReceipt';
const sourcePath = path.join(root, 'contracts', `${contractName}.sol`);
const artifactPath = path.join(root, 'artifacts', `${contractName}.json`);
const deploymentPath = path.join(root, 'deployments', 'arc-testnet.json');
const standardJsonPath = path.join(root, 'artifacts', `${contractName}.standard-json.json`);

const [source, artifactRaw, deploymentRaw] = await Promise.all([
  readFile(sourcePath, 'utf8'),
  readFile(artifactPath, 'utf8'),
  readFile(deploymentPath, 'utf8'),
]);
const artifact = JSON.parse(artifactRaw);
const deployment = JSON.parse(deploymentRaw);

const compilerVersion = artifact.compilerVersion.startsWith('v')
  ? artifact.compilerVersion
  : `v${artifact.compilerVersion}`;
const standardJson = {
  language: 'Solidity',
  sources: {
    [`${contractName}.sol`]: { content: source },
  },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: {
      '*': {
        '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'],
      },
    },
  },
};

await writeFile(standardJsonPath, `${JSON.stringify(standardJson, null, 2)}\n`);

const localOutput = JSON.parse(solc.compile(JSON.stringify(standardJson)));
const errors = localOutput.errors || [];
if (errors.some((item) => item.severity === 'error')) {
  for (const item of errors) console.error(item.formattedMessage.trim());
  throw new Error('Local compile failed; verification was not submitted.');
}

const endpoint = `${ARC_EXPLORER_URL}/api/v2/smart-contracts/${deployment.address}/verification/via/standard-input`;
const form = new FormData();
form.set('compiler_version', compilerVersion);
form.set('contract_name', contractName);
form.set('autodetect_constructor_args', 'true');
form.set('license_type', 'mit');
form.set('files[0]', new Blob([JSON.stringify(standardJson)], { type: 'application/json' }), `${contractName}.standard-json.json`);

console.log(`Submitting verification for ${deployment.address}`);
console.log(`Endpoint: ${endpoint}`);

const response = await fetch(endpoint, {
  method: 'POST',
  body: form,
  headers: { Accept: 'application/json' },
});

const text = await response.text();
const result = {
  ok: response.ok,
  status: response.status,
  endpoint,
  contractAddress: deployment.address,
  compilerVersion,
  response: text,
  submittedAt: new Date().toISOString(),
  standardJsonPath,
};

await writeFile(path.join(root, 'deployments', 'arc-testnet-verification.json'), `${JSON.stringify(result, null, 2)}\n`);

if (!response.ok) {
  console.error(text || `HTTP ${response.status}`);
  throw new Error('Contract verification submission failed.');
}

console.log('Verification submitted.');
if (text) console.log(text);
