import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ArrowRight, ArrowUpRight, Radio } from 'lucide-react';
import { address } from '@solana/kit';
import { walletTransaction, type ChainConfig } from '@hurricash/sdk/chain';
import {
  formatUnits,
  parseUnits,
  registerBootstrapOperator,
  stakeOperator,
  updateOperator,
  unstakeOperator,
  type Directory,
} from '@hurricash/sdk/relayers';
import { network, short, WalletConnection, useWallet, type JobState } from './wallet';
import { api, activeEndpoint, nodeAt, pollAfterRead } from './connection';
import { RpcConnection } from './RpcConnection';

import { assertClassicRelease } from '@hurricash/classic/chain';
import { release } from './classic-release';
import { checkRegistration, registrationEndpoint } from '@hurricash/classic/registration';
import { classicDirectory } from './relayer-health';

async function checkRegistryRelease() {
  const endpoint = activeEndpoint();
  if (!endpoint || !release) throw Error('Mainnet registry verification is unavailable.');
  await assertClassicRelease(nodeAt(endpoint), release);
}
type Action = 'Register' | 'Stake' | 'Update' | 'Unstake';
export function Relayers() {
  const session = useWallet();
  const [list, setList] = useState<Directory | null>(null),
    [cfg, setCfg] = useState<ChainConfig | null>(null),
    [loadError, setLoadError] = useState('');
  const [action, setAction] = useState<Action>('Stake'),
    [amount, setAmount] = useState(''),
    [worker, setWorker] = useState(''),
    [endpoint, setEndpoint] = useState(''),
    [bps, setBps] = useState(30);
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [receipt, setReceipt] = useState<JobState | null>(null),
    [revision, setRevision] = useState(0);
  const locked = useRef(false);
  const own = list?.operators.find((o) => o.operator === session.account?.address);
  const publicMode = list?.stakingMode === 'required';
  const allowed =
    list?.stakingMode === 'required' ||
    (list?.stakingMode === 'bootstrap' && list.bootstrapOperator === session.account?.address);
  useEffect(() => {
    let mounted = true;
    const request = new AbortController();
    const refresh = async () => {
      try {
        await checkRegistryRelease();
        const [current, info] = await Promise.all([
          api<Directory>('relayers'),
          api<ChainConfig>('relay/config'),
        ]);
        if (current.genesis !== info.genesis) throw new Error('Gateway network mismatch.');
        const checked = await classicDirectory(current, release, request.signal);
        if (mounted) {
          setList(checked);
          setCfg(info);
          setLoadError('');
        }
      } catch (e) {
        if (mounted) {
          setLoadError((e as Error).message);
          setCfg(null);
        }
      }
    };
    const stop = pollAfterRead(refresh, 6000);
    return () => {
      mounted = false;
      request.abort();
      stop();
    };
  }, [revision]);
  useEffect(() => {
    const remaining = BigInt(list?.requiredStakeBaseUnits ?? 0) - BigInt(own?.stakedUnits ?? 0);
    setAmount(remaining > 0n ? formatUnits(remaining, list!.decimals!) : '');
    setError('');
    setWorker(own?.worker ?? '');
    setEndpoint(own?.endpoint ?? '');
    setBps(own?.feeBps ?? 30);
    setAction(list?.stakingMode === 'bootstrap' ? (own ? 'Update' : 'Register') : 'Stake');
  }, [
    own?.address,
    own?.worker,
    own?.feeBps,
    own?.endpoint,
    session.account?.address,
    list?.stakingMode,
    list?.requiredStakeBaseUnits,
    list?.decimals,
    own?.stakedUnits,
  ]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (locked.current || !allowed || !session.account || !list?.reserveLamports || !cfg) return;
    locked.current = true;
    setBusy('Preparing transaction…');
    setError('');
    setReceipt(null);
    try {
      await checkRegistryRelease();
      const [conn, fresh] = await Promise.all([
        api<ChainConfig>('relay/config'),
        api<Directory>('relayers'),
      ]);
      if (
        fresh.genesis !== list.genesis ||
        fresh.tokenProgram !== list.tokenProgram || fresh.decimals !== list.decimals ||
        fresh.activationSupplyBaseUnits !== list.activationSupplyBaseUnits ||
        fresh.requiredStakeBaseUnits !== list.requiredStakeBaseUnits || fresh.reserveLamports !== list.reserveLamports ||
        fresh.registry !== list.registry ||
        fresh.stakingMode !== list.stakingMode ||
        fresh.mint !== list.mint ||
        fresh.bootstrapOperator !== list.bootstrapOperator
      )
        throw new Error('The registry changed. Review the current registration terms.');
      if (
        (action === 'Register' && fresh.stakingMode !== 'bootstrap') ||
        ((action === 'Stake' || action === 'Unstake') && (!fresh.mint || fresh.decimals === null))
      )
        throw new Error('This action is unavailable in the current staking phase.');
      if (conn.genesis !== list.genesis)
        throw new Error('The active network changed. Refresh the directory.');
      const owner = address(session.account.address),
        qty = action === 'Stake' || action === 'Unstake' ? parseUnits(amount, list.decimals!) : 0n;
      const updated = fresh.operators.find((op) => op.operator === owner);
      if (updated?.address !== own?.address || updated?.stakedUnits !== own?.stakedUnits ||
          updated?.worker !== own?.worker || updated?.endpoint !== own?.endpoint ||
          updated?.feeBps !== own?.feeBps)
        throw Error('Your operator record changed. Review the updated details before signing.');
      if ((action === 'Stake' || action === 'Unstake') && qty === 0n)
        throw new Error('Enter a positive HURRI amount.');
      if (
        action === 'Stake' &&
        BigInt(own?.stakedUnits ?? 0) + qty <
          BigInt(list.requiredStakeBaseUnits)
      )
        throw new Error('The escrow must hold at least ' + list.requiredStake + ' HURRI after staking.');
      if (action === 'Unstake' && qty > BigInt(own?.stakedUnits ?? 0))
        throw new Error('This amount exceeds your escrow balance.');
      if (action !== 'Unstake') registrationEndpoint(endpoint);
      if (fresh.stakingMode === 'required' && action !== 'Register') {
        const rpc = activeEndpoint();
        if (!rpc) throw Error('Connect to a Solana Mainnet RPC to check your balances.');
        await checkRegistration(nodeAt(rpc), fresh, owner,
          address(action === 'Unstake' ? updated!.worker : worker), qty, action);
      }
      const ix =
        action === 'Register'
          ? await registerBootstrapOperator(
              address(list.registry),
              owner,
              address(worker),
              bps,
              endpoint,
            )
          : action === 'Unstake'
            ? await unstakeOperator(list, owner, qty)
            : action === 'Update'
              ? await updateOperator(address(list.registry), owner, address(worker), bps, endpoint)
              : await stakeOperator(list, owner, address(worker), bps, endpoint, qty);
      await session.send(conn, walletTransaction(conn, owner, [ix]), setReceipt, setBusy);
      setRevision((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      locked.current = false;
      setBusy('');
    }
  }
  return (
    <section className="pool-section operator-page">
      <div className="wrap">
        <div className="operator-title">
          <div>
            <h1>
              Relayers<span>.</span>
            </h1>
            <p className="intro">Choose who submits your withdrawal and see what they charge.</p>
          </div>
          <a className="button primary" href="#registration">
            Become a relayer <ArrowRight size={16} />
          </a>
        </div>
        <div className="directory-heading">
          <h2>Operator directory</h2>
          <span className="mono">
            {cfg ? network(cfg) : loadError ? 'Unavailable' : 'Connecting…'}
          </span>
        </div>
        <RpcConnection disabled={!!busy} />
        {loadError && <p role="alert">{loadError}</p>}
        {!list && !loadError && <div className="skeleton" aria-label="Loading relayers" />}
        {list?.operators.length === 0 && (
          <p className="empty-directory">No operators have registered on this network.</p>
        )}
        {!!list?.operators.length && (
          <div className="directory-table">
            <table>
              <caption className="sr-only">Registered withdrawal relayers</caption>
              <thead>
                <tr>
                  <th>Worker</th>
                  <th>Fee</th>
                  <th>HURRI staked</th>
                  <th>Operating SOL</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.operators.map((o) => (
                  <tr key={o.address}>
                    <td>
                      <details>
                        <summary className="mono">{short(o.worker)}</summary>
                        <dl>
                          <dt>Relayer record</dt>
                          <dd>{o.address}</dd>
                          <dt>Worker wallet</dt>
                          <dd>{o.worker}</dd>
                          <dt>Operator</dt>
                          <dd>{o.operator}</dd>
                          <dt>Endpoint</dt>
                          <dd>{o.endpoint}</dd>
                          <dt>Last heartbeat</dt>
                          <dd>
                            {o.lastHeartbeat
                              ? new Date(o.lastHeartbeat * 1000).toISOString()
                              : 'Awaiting first heartbeat'}
                          </dd>
                        </dl>
                      </details>
                    </td>
                    <td>{(o.feeBps / 100).toFixed(2)}%</td>
                    <td>{formatUnits(BigInt(o.stakedUnits), list.decimals ?? 0)}</td>
                    <td>{formatUnits(BigInt(o.operatingLamports), 9)}</td>
                    <td>
                      <span className={o.eligible ? 'online' : ''}>{o.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="split lab-grid operator-form" id="registration">
          <div className="pool-copy">
            <h2>
              Become a relayer<span>.</span>
            </h2>
            <p>
              {publicMode
                ? 'Fund a dedicated worker wallet with SOL and keep your HTTPS endpoint and Solana RPC online around the clock.'
                : list?.stakingMode === 'bootstrap'
                  ? 'Only the designated operator can register until HURRI staking opens.'
                  : 'Checking registration on Solana Mainnet.'}
            </p>
            <dl className="pool-spec">
              <div>
                <dt>Public stake per relayer</dt>
                <dd>{publicMode ? list.requiredStake + ' HURRI' : '0.5% of total supply at activation'}</dd>
              </div>
              {publicMode && (
                <div>
                  <dt>Supply at activation</dt>
                  <dd>{formatUnits(BigInt(list.activationSupplyBaseUnits!), list.decimals!)} HURRI</dd>
                </div>
              )}
              {list?.stakingMode === 'bootstrap' && (
                <div>
                  <dt>Launch operator</dt>
                  <dd className="address-full">{list.bootstrapOperator}</dd>
                </div>
              )}
              <div>
                <dt>Withdrawal fee</dt>
                <dd>0.25% – 0.35%</dd>
              </div>
              <div>
                <dt>Operating reserve</dt>
                <dd>
                  {list?.reserveLamports
                    ? formatUnits(BigInt(list.reserveLamports), 9) + ' SOL'
                    : 'Awaiting registry'}
                </dd>
              </div>
              <div>
                <dt>HURRI mint</dt>
                <dd className="address-full">
                  {list?.mint ??
                    (list?.stakingMode === 'bootstrap'
                      ? 'Staking has not started'
                      : 'Awaiting registry')}
                </dd>
              </div>
            </dl>
            {publicMode && (
              <p>
                Connect your operator wallet to manage the stake. Use a separate worker wallet
                for transaction fees. Keep its private key on your server.
              </p>
            )}
            <div className="operator-guides">
              <Link className="under-link" to="/docs/relayers#set-up-with-an-agent">
                Set up with an agent <ArrowUpRight size={15} />
              </Link>
              <Link className="under-link" to="/docs/relayers">
                Operator guide <ArrowUpRight size={15} />
              </Link>
            </div>
          </div>
          <div className="console">
            <div className="console-inner">
              <WalletConnection session={session} busy={!!busy} />
              {own && publicMode && (
                <dl className="pool-spec">
                  <div><dt>Your stake</dt><dd>{formatUnits(BigInt(own.stakedUnits), list.decimals!)} HURRI</dd></div>
                  <div><dt>Relayer record</dt><dd className="address-full">{own.address}</dd></div>
                </dl>
              )}
              {own && list?.stakingMode === 'required' && (
                <div className="tabbar" role="group" aria-label="Operator action">
                  {(['Stake', 'Update', 'Unstake'] as const).map((item) => (
                    <button
                      type="button"
                      className={item === action ? 'active' : ''}
                      aria-pressed={item === action}
                      disabled={!!busy}
                      key={item}
                      onClick={() => {
                        setAction(item);
                        setError('');
                        setReceipt(null);
                      }}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}
              <form className="chain-form operator-controls" onSubmit={send}>
                <fieldset disabled={!!busy || !allowed}>
                  {(action === 'Stake' || action === 'Unstake') && (
                    <label>
                      HURRI amount
                      <input
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        required
                      />
                    </label>
                  )}
                  {action !== 'Unstake' && (
                    <>
                      <label>
                        Worker wallet
                        <input
                          value={worker}
                          readOnly={!!own && action === 'Stake'}
                          onChange={(e) => setWorker(e.target.value.trim())}
                          placeholder="Base58 Solana address"
                          autoCapitalize="none"
                          spellCheck={false}
                          required
                        />
                      </label>
                      <label>
                        HTTPS endpoint
                        <input
                          type="url"
                          value={endpoint}
                          readOnly={!!own && action === 'Stake'}
                          onChange={(e) => setEndpoint(e.target.value.trim())}
                          placeholder="https://relay.example.com"
                          required
                        />
                      </label>
                      <label>
                        Withdrawal fee
                        <select
                          aria-label="Withdrawal fee"
                          value={bps}
                          disabled={!!own && action === 'Stake'}
                          onChange={(e) => setBps(Number(e.target.value))}
                        >
                          {Array.from({ length: 11 }, (_, i) => 25 + i).map((b) => (
                            <option key={b} value={b}>
                              {(b / 100).toFixed(2)}%
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {publicMode && action === 'Stake' && !own && (
                    <p>Registration creates your on-chain record and token escrow. Your wallet also funds the new accounts in SOL.</p>
                  )}
                  {action === 'Unstake' && (
                    <p>
                      The tokens return to your wallet. A balance below {list?.requiredStake} HURRI takes the worker
                      out of withdrawal selection.
                    </p>
                  )}
                  <button
                    type="submit"
                    className="button primary"
                    disabled={
                      !allowed || !session.account || !cfg || !list?.reserveLamports || !!busy
                    }
                  >
                    {busy ||
                      {
                        Register: 'Register relayer',
                        Stake: own ? 'Add HURRI' : 'Stake HURRI and register',
                        Update: 'Save operator settings',
                        Unstake: 'Return HURRI to wallet',
                      }[action]}
                    <Radio size={16} />
                  </button>
                </fieldset>
              </form>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              {receipt && (
                <div role="status" className="result">
                  <strong>
                    {receipt.state === 'finalized' ? 'Transaction finalized' : receipt.state}
                  </strong>
                  <code className="address-full">{receipt.signature}</code>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
