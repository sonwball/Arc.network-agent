# Arc Developer Lab

A clean, public-ready Arc Testnet developer workspace for building without exposing private wallets. It includes reusable contract templates, Arc native USDC order handling, contract verification scripts, Circle App Kit status checks, ERC-8004 agent registration examples, ERC-8183 job workflow examples, and optional daily interaction tooling.

## What This Repo Does

- Deploy and verify `ArcPaymentReceipt`, a simple native USDC payment receipt contract.
- Run a small backend with an orders table and Circle webhook endpoint.
- Connect a local React/Vite checkout interface to Arc Testnet.
- Register ERC-8004 agent metadata through the public Arc IdentityRegistry.
- Exercise ERC-8183 job flows with independent wallet roles.
- Generate non-sensitive interaction queues and asset templates for testing.

## Privacy Model

This public repo intentionally excludes all real wallet material:

- Private keys live in `.env` or ignored files under `secrets/`.
- Deployment outputs live in ignored `deployments/`.
- Runtime databases live in ignored `data/`.
- Reports, logs, generated source, and artifacts are ignored.
- Do not commit real wallet addresses unless you intentionally want them public.

The only addresses committed by default are public protocol contract addresses from Arc/Circle testnet configuration.

## Quick Start

```bash
cp .env.example .env
npm install
npm run compile
npm run wallet
```

Set `PRIVATE_KEY` in `.env` or put local test keys in `secrets/private-keys.txt`. Never commit those files.

Deploy and verify the receipt contract:

```bash
npm run deploy
npm run verify:contract
```

Start the backend and app:

```bash
npm run server
npm run dev
```

The deployment script writes local runtime files into ignored folders so your public source remains clean.

## Arc Developer Tasks

Register an ERC-8004 agent profile in dry-run mode:

```bash
node scripts/register-independent-erc8004-agents.mjs --keys=secrets/private-keys.txt --dry-run
```

Run an ERC-8183 job workflow in dry-run mode:

```bash
node scripts/run-independent-erc8183-jobs.mjs --keys=secrets/private-keys.txt --dry-run
```

When you are ready to send transactions, remove `--dry-run` and use conservative randomized delays, for example:

```bash
node scripts/register-independent-erc8004-agents.mjs --keys=secrets/private-keys.txt --min-delay=300 --max-delay=1200
node scripts/run-independent-erc8183-jobs.mjs --keys=secrets/private-keys.txt --min-delay=300 --max-delay=1200
```

## Circle App Kit

Create the relevant Circle keys in the Circle console, then set optional values in `.env`:

```bash
CIRCLE_KIT_KEY=
CIRCLE_API_KEY=
CIRCLE_ENTITY_SECRET=
CIRCLE_WEBHOOK_SECRET=
```

Check local status:

```bash
npm run appkit:status
```

## Recommended GitHub Flow

```bash
git init
git add .
git commit -m "Initial public Arc developer lab"
git branch -M main
git remote add origin git@github.com:YOUR_NAME/YOUR_REPO.git
git push -u origin main
```

Before pushing, run the checklist in `docs/github-publishing.md`.
