# GitHub Publishing Checklist

Use this checklist before pushing a public repository.

1. Keep secrets outside git:
   - `.env`
   - `secrets/`
   - `data/`
   - `deployments/`
   - `reports/`
   - `logs/`
2. Run a secret scan:

```bash
grep -RInE '0x[a-fA-F0-9]{64}' . --exclude-dir=node_modules --exclude-dir=.git || true
grep -RInE '0x[a-fA-F0-9]{40}' . --exclude-dir=node_modules --exclude-dir=.git || true
```

3. Only these public protocol addresses should appear in source by default:
   - `0x8004A818BFB912233c491871b3d84c89A494BD9e` Arc ERC-8004 IdentityRegistry
   - `0x0747EEf0706327138c69792bF28Cd525089e4583` Arc ERC-8183 AgenticCommerce
   - `0x3600000000000000000000000000000000000000` Arc Testnet USDC

4. Create and push:

```bash
git init
git add .
git commit -m "Initial public Arc developer lab"
git branch -M main
git remote add origin git@github.com:YOUR_NAME/YOUR_REPO.git
git push -u origin main
```

If you use HTTPS, use a GitHub personal access token instead of a password.
