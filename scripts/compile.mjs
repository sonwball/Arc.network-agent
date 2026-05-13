import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import solc from 'solc';

const root = process.cwd();
const contractName = 'ArcPaymentReceipt';
const sourcePath = path.join(root, 'contracts', `${contractName}.sol`);
const source = await readFile(sourcePath, 'utf8');

const input = {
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

const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = output.errors || [];
for (const item of errors) {
  const level = item.severity === 'error' ? 'error' : 'warn';
  console[level](item.formattedMessage.trim());
}
if (errors.some((item) => item.severity === 'error')) {
  process.exit(1);
}

const compiled = output.contracts[`${contractName}.sol`][contractName];
const artifact = {
  contractName,
  abi: compiled.abi,
  bytecode: `0x${compiled.evm.bytecode.object}`,
  deployedBytecode: `0x${compiled.evm.deployedBytecode.object}`,
  compilerVersion: solc.version(),
};

await mkdir(path.join(root, 'artifacts'), { recursive: true });
await mkdir(path.join(root, 'web', 'src', 'generated'), { recursive: true });
await writeFile(
  path.join(root, 'artifacts', `${contractName}.json`),
  `${JSON.stringify(artifact, null, 2)}\n`
);
await writeFile(
  path.join(root, 'artifacts', `${contractName}.standard-json.json`),
  `${JSON.stringify(input, null, 2)}\n`
);
await writeFile(
  path.join(root, 'web', 'src', 'generated', `${contractName}.js`),
  `export const ${contractName}Abi = ${JSON.stringify(compiled.abi, null, 2)};\n`
);

console.log(`Compiled ${contractName} with ${solc.version()}`);
