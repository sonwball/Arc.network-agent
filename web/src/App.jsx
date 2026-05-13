import { useEffect, useMemo, useState } from 'react';
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  formatEther,
  http,
  isAddress,
  parseEther,
} from 'viem';
import { ArcPaymentReceiptAbi } from './generated/ArcPaymentReceipt.js';
import { confirmOrder, createOrder, getCircleStatus, getHealth, listOrders } from './api.js';

const ARC_CHAIN_ID = Number(import.meta.env.VITE_ARC_CHAIN_ID || 5042002);
const ARC_RPC_URL = import.meta.env.VITE_ARC_RPC_URL || 'https://rpc.testnet.arc.network';
const ARC_EXPLORER_URL = import.meta.env.VITE_ARC_EXPLORER_URL || 'https://testnet.arcscan.app';
const ARC_CHAIN_HEX = `0x${ARC_CHAIN_ID.toString(16)}`;

const arcChain = {
  id: ARC_CHAIN_ID,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [ARC_RPC_URL] } },
  blockExplorers: { default: { name: 'Arc Testnet Explorer', url: ARC_EXPLORER_URL } },
  testnet: true,
};

function shortAddress(address) {
  return address ? `${address.slice(0, 6)}...${address.slice(-4)}` : '';
}

function formatAmount(value) {
  const numeric = Number(value || 0);
  return numeric.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function App() {
  const [account, setAccount] = useState('');
  const [chainId, setChainId] = useState(null);
  const [balance, setBalance] = useState('0');
  const [recipient, setRecipient] = useState('');
  const [directAmount, setDirectAmount] = useState('0.001');
  const [orderAmount, setOrderAmount] = useState('0.001');
  const [orderLabel, setOrderLabel] = useState('Arc checkout');
  const [activeOrder, setActiveOrder] = useState(null);
  const [orders, setOrders] = useState([]);
  const [health, setHealth] = useState(null);
  const [circle, setCircle] = useState(null);
  const [status, setStatus] = useState('Ready');
  const [txHash, setTxHash] = useState('');

  const hasWallet = typeof window !== 'undefined' && Boolean(window.ethereum);
  const contractAddress = health?.payment?.contract?.address || import.meta.env.VITE_PAYMENT_CONTRACT_ADDRESS || '';
  const hasContract = isAddress(contractAddress);

  const publicClient = useMemo(
    () => createPublicClient({ chain: arcChain, transport: http(ARC_RPC_URL) }),
    []
  );

  async function refresh(nextAccount = account) {
    const [healthData, orderData, circleData] = await Promise.all([
      getHealth(),
      listOrders(),
      getCircleStatus().catch((error) => ({ error: error.message })),
    ]);
    setHealth(healthData);
    setOrders(orderData.orders);
    setCircle(circleData);

    if (!nextAccount || !hasWallet) return;
    const [walletChainId, walletBalance] = await Promise.all([
      window.ethereum.request({ method: 'eth_chainId' }),
      publicClient.getBalance({ address: nextAccount }),
    ]);
    setChainId(Number(walletChainId));
    setBalance(formatEther(walletBalance));
  }

  async function addOrSwitchArc() {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: ARC_CHAIN_HEX }] })
      .catch(async (error) => {
        if (error.code !== 4902) throw error;
        await window.ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: ARC_CHAIN_HEX,
            chainName: 'Arc Testnet',
            nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
            rpcUrls: [ARC_RPC_URL],
            blockExplorerUrls: [ARC_EXPLORER_URL],
          }],
        });
      });
  }

  async function connect() {
    try {
      if (!hasWallet) throw new Error('No injected wallet found.');
      setStatus('Connecting wallet...');
      await addOrSwitchArc();
      const [address] = await window.ethereum.request({ method: 'eth_requestAccounts' });
      setAccount(address);
      await refresh(address);
      setStatus('Connected.');
    } catch (error) {
      setStatus(error.shortMessage || error.message || 'Wallet connection failed.');
    }
  }

  async function sendDirectPayment(event) {
    event.preventDefault();
    try {
      if (!isAddress(recipient)) throw new Error('Recipient address is invalid.');
      const walletClient = createWalletClient({ chain: arcChain, transport: custom(window.ethereum) });
      setStatus('Waiting for wallet confirmation...');
      const hash = await walletClient.sendTransaction({ account, to: recipient, value: parseEther(directAmount) });
      setTxHash(hash);
      setStatus('Waiting for confirmation...');
      await publicClient.waitForTransactionReceipt({ hash });
      await refresh();
      setStatus('Direct payment confirmed.');
    } catch (error) {
      setStatus(error.shortMessage || error.message || 'Payment failed.');
    }
  }

  async function startOrder(event) {
    event.preventDefault();
    try {
      setStatus('Creating order...');
      const result = await createOrder({ amount: orderAmount, label: orderLabel, customerAddress: account });
      setActiveOrder(result.order);
      await refresh();
      setStatus('Order ready.');
    } catch (error) {
      setStatus(error.message || 'Order creation failed.');
    }
  }

  async function payActiveOrder() {
    try {
      if (!activeOrder) throw new Error('Create an order first.');
      if (!hasContract) throw new Error('Contract is not deployed.');
      const walletClient = createWalletClient({ chain: arcChain, transport: custom(window.ethereum) });
      const data = encodeFunctionData({
        abi: ArcPaymentReceiptAbi,
        functionName: 'pay',
        args: [activeOrder.memo],
      });
      setStatus('Waiting for wallet confirmation...');
      const hash = await walletClient.sendTransaction({
        account,
        to: activeOrder.contractAddress,
        value: BigInt(activeOrder.amountWei),
        data,
      });
      setTxHash(hash);
      setStatus('Confirming order...');
      await publicClient.waitForTransactionReceipt({ hash });
      const confirmed = await confirmOrder(activeOrder.id, hash);
      setActiveOrder(confirmed.order);
      await refresh();
      setStatus('Order paid and recorded.');
    } catch (error) {
      setStatus(error.shortMessage || error.message || 'Order payment failed.');
    }
  }

  useEffect(() => {
    refresh().catch((error) => setStatus(error.message));
  }, []);

  useEffect(() => {
    if (!hasWallet) return undefined;
    const onAccounts = ([address]) => {
      setAccount(address || '');
      if (address) refresh(address);
    };
    const onChain = (hexChainId) => setChainId(Number(hexChainId));
    window.ethereum.on?.('accountsChanged', onAccounts);
    window.ethereum.on?.('chainChanged', onChain);
    return () => {
      window.ethereum.removeListener?.('accountsChanged', onAccounts);
      window.ethereum.removeListener?.('chainChanged', onChain);
    };
  }, [hasWallet]);

  return (
    <main className="shell">
      <section className="topbar">
        <div>
          <p className="eyebrow">Arc Developer Lab</p>
          <h1>USDC Checkout</h1>
        </div>
        <button className="primary" onClick={account ? () => refresh() : connect} disabled={!hasWallet}>
          {account ? shortAddress(account) : 'Connect'}
        </button>
      </section>

      <section className="metrics" aria-label="System status">
        <div>
          <span>Wallet</span>
          <strong>{account ? shortAddress(account) : 'Not connected'}</strong>
        </div>
        <div>
          <span>Balance</span>
          <strong>{formatAmount(balance)} USDC</strong>
        </div>
        <div>
          <span>Contract</span>
          <strong>{hasContract ? shortAddress(contractAddress) : 'Missing'}</strong>
        </div>
        <div>
          <span>Received</span>
          <strong>{formatAmount(health?.totals?.totalReceived)} USDC</strong>
        </div>
      </section>

      <section className="workbench">
        <form onSubmit={startOrder} className="panel">
          <div className="panelHead">
            <h2>Order</h2>
            <span>{activeOrder?.status || 'pending'}</span>
          </div>
          <label>
            Label
            <input value={orderLabel} onChange={(event) => setOrderLabel(event.target.value)} />
          </label>
          <label>
            Amount
            <input value={orderAmount} onChange={(event) => setOrderAmount(event.target.value)} inputMode="decimal" />
          </label>
          <button className="primary full" type="submit">Create Order</button>
          <button className="secondary full space" type="button" disabled={!account || !activeOrder} onClick={payActiveOrder}>
            Pay Order
          </button>
        </form>

        <form onSubmit={sendDirectPayment} className="panel">
          <div className="panelHead">
            <h2>Send</h2>
            <span>Native USDC</span>
          </div>
          <label>
            Recipient
            <input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="0x..." />
          </label>
          <label>
            Amount
            <input value={directAmount} onChange={(event) => setDirectAmount(event.target.value)} inputMode="decimal" />
          </label>
          <button className="primary full" disabled={!account} type="submit">Send USDC</button>
        </form>
      </section>

      <section className="adminGrid">
        <div className="panel">
          <div className="panelHead">
            <h2>Orders</h2>
            <span>{orders.length}</span>
          </div>
          <div className="table">
            {orders.slice(0, 8).map((order) => (
              <button key={order.id} type="button" className="row" onClick={() => setActiveOrder(order)}>
                <span>{order.id}</span>
                <strong>{order.amountDecimal} USDC</strong>
                <em>{order.status}</em>
              </button>
            ))}
          </div>
        </div>

        <div className="panel">
          <div className="panelHead">
            <h2>Circle</h2>
            <span>{circle?.configured?.apiKeyConfigured ? 'API ready' : 'API missing'}</span>
          </div>
          <div className="keyGrid">
            <span>Kit Key</span><strong>{circle?.configured?.kitKeyConfigured ? 'configured' : 'missing'}</strong>
            <span>API Key</span><strong>{circle?.configured?.apiKeyConfigured ? 'configured' : 'missing'}</strong>
            <span>Entity Secret</span><strong>{circle?.configured?.entitySecretConfigured ? 'configured' : 'missing'}</strong>
            <span>Webhook Secret</span><strong>{circle?.configured?.webhookSecretConfigured ? 'configured' : 'optional'}</strong>
          </div>
        </div>
      </section>

      <section className="statusLine">
        <div>
          <span>Status</span>
          <strong>{status}</strong>
        </div>
        {txHash && <a href={`${ARC_EXPLORER_URL}/tx/${txHash}`} target="_blank" rel="noreferrer">View transaction</a>}
      </section>
    </main>
  );
}

export default App;
