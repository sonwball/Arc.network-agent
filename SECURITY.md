# Security Policy

This repository is designed to be safe for public GitHub use.

Never commit:

- Private keys or seed phrases
- `.env` files
- Wallet lists
- Deployment reports
- Real order databases
- Generated contracts that include personal wallet addresses

Use `.env.example` for documentation and keep real values in local `.env` or ignored files under `secrets/`.

If a secret is accidentally committed, rotate the affected key immediately and rewrite the public repository history before sharing it.
