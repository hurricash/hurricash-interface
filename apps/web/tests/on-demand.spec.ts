import { test, expect } from '@playwright/test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { address, getBase58Decoder } from '@solana/kit';
import { classicMainnetGenesis, classicProgram } from '@hurricash/classic/chain';
import type { Directory } from '@hurricash/sdk/relayers';
import { classicDirectory, checkedClassicQuote, mayCheckWorker } from '../src/relayer-health';

const pin = { genesis: classicMainnetGenesis, sha256: 'a'.repeat(64), slot: 12, authority: null,
  registry: { sha256: 'b'.repeat(64), slot: 10, authority: null } };
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const worker = getBase58Decoder().decode(publicKey.export({format:'der',type:'spki'}).subarray(-32));
const record = address('FHxuzaQLLNeCA2MEEWtKjMmqyXv9eK11hciekHkKjRcJ');
const op = { address: record, operator: 'bootstrap', worker, feeBps: 30, stakedUnits:'0', operatingLamports:'50005000',
  lastHeartbeat:0, observedSlot:0, status:'Offline', eligible:false, endpoint:'https://hurri.cash/mainnet-worker' };
const list: Directory = {
  genesis: pin.genesis, stakingMode:'bootstrap', bootstrapOperator:op.operator, registry:'registry',
  mint:null,tokenProgram:null,decimals:null,requiredStake:'0',requiredStakeBaseUnits:'0',activationSupplyBaseUnits:null,reserveLamports:'50000000',heartbeatSeconds:120,
  minFeeBps:25,maxFeeBps:35, operators:[op],
};
const signal = new AbortController().signal;
const original = globalThis.fetch;
const locationBefore = Object.getOwnPropertyDescriptor(globalThis, 'location');
test.beforeEach(() => Object.defineProperty(globalThis, 'location', { configurable:true, value:new URL('https://hurri.cash/pool') }));
test.afterEach(() => {
  globalThis.fetch = original;
  if (locationBefore) Object.defineProperty(globalThis,'location',locationBefore);
  else Reflect.deleteProperty(globalThis,'location');
});
function response(challenge: string, ready=true) {
  const text=['HURRI/availability/2',pin.genesis,record,worker,challenge,'on-demand',ready?'1':'0'].join('/');
  return { genesis:pin.genesis, record, worker, challenge, available:ready, liveness:'on-demand',
    classic: { ...pin, program:classicProgram },
    availabilitySignature:sign(null,Buffer.from(text),privateKey).toString('base64') };
}

test('an on-demand quote requires a new signature at each check, and never changes the RPC snapshot', async () => {
  const seen = new Set();
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin+url.pathname).toBe(op.endpoint+'/health');
    expect([...url.searchParams.keys()]).toEqual(['challenge']);
    expect(init?.body).toBeUndefined();
    expect(init?.redirect).toBe('error');
    expect(init?.credentials).toBe('omit');
    expect(init?.referrerPolicy).toBe('no-referrer');
    const nonce=url.searchParams.get('challenge')!;
    expect(nonce).toMatch(/^[a-f0-9]{32}$/);
    expect(seen.has(nonce)).toBe(false);
    seen.add(nonce);
    return Response.json(response(nonce));
  };
  const directory = await classicDirectory(list,pin,signal);
  expect(directory.operators[0].eligible).toBe(true);
  expect(op.eligible).toBe(false);
  for (let n=0; n<2; n++) {
    const quote = await checkedClassicQuote({directory:async()=>list},'0.1',record,pin,signal);
    expect(quote.feeLamports).toBe('300000');
    expect(quote.recipientLamports).toBe('99700000');
  }
  expect(seen.size).toBe(3);
});

test('tampered readiness, identity, release and replayed nonces never turn a stale record into a quote',async () => {
  for (const tamper of [
    (s:string)=>({ ...response(s,false), available:true }),
    (s:string)=>({ ...response('0'.repeat(32)), challenge:s }),
    (s:string)=>({ ...response(s), worker:record }),
    (s:string)=>({ ...response(s), record:worker }),
    (s:string)=>({ ...response(s), availabilitySignature:null }),
    (s:string)=>({ ...response(s), availabilitySignature:'A'.repeat(86)+'==' }),
    (s:string)=>({ ...response(s), liveness:undefined }),
    (s:string)=>({ ...response(s), classic:{ ...pin,program:classicProgram,slot:22 } }),
  ]) {
    globalThis.fetch = async input => Response.json(tamper(new URL(String(input)).searchParams.get('challenge')!));
    expect((await classicDirectory(list,pin,signal)).operators[0].eligible).toBe(false);
    await expect(checkedClassicQuote({directory:async()=>list},'0.1',record,pin,signal)).rejects.toThrow();
  }
});

test('third parties are contacted only after selection and balances and stakes remain binding',async () => {
  let calls=0;
  globalThis.fetch=async input => {
    calls++;
    return Response.json(response(new URL(String(input)).searchParams.get('challenge')!));
  };
  for (const change of [
    {status:'Operating balance low'}, {status:'Restricted to the bootstrap operator'},
    {status:'Below stake minimum'}, {operatingLamports:'50004999'},
  ]) {
    const item = {...op,...change};
    const updated = {...list,operators:[item]};
    expect(mayCheckWorker(updated,item)).toBe(false);
    await expect(checkedClassicQuote({directory:async()=>updated},'1',record,pin,signal)).rejects.toThrow();
  }
  const third = { ...list, operators:[{...op,endpoint:'https://independent.example/relay'}] };
  expect((await classicDirectory(third,pin,signal)).operators[0].eligible).toBe(false);
  expect(calls).toBe(0);
  expect((await checkedClassicQuote({directory:async()=>third},'1',record,pin,signal)).worker).toBe(worker);
  expect(calls).toBe(1);
});

test('a fresh bootstrap record still requires a signed, bounded response on Mainnet', async () => {
  const fresh = { ...list, operators:[{ ...op, eligible:true, status:'Available' }] };
  let calls = 0;
  for (const variant of ['unsigned', 'oversized', 'unavailable']) {
    globalThis.fetch = async input => {
      calls++;
      const nonce = new URL(String(input)).searchParams.get('challenge')!;
      const reply = response(nonce, variant !== 'unavailable');
      if (variant === 'oversized') return Response.json({ ...reply, padding:'a'.repeat(8192) });
      if (variant === 'unsigned') return Response.json({ ...reply, liveness:undefined, availabilitySignature:undefined });
      return Response.json(reply);
    };
    expect((await classicDirectory(fresh, pin, signal)).operators[0].eligible).toBe(false);
    await expect(checkedClassicQuote({directory:async()=>fresh},'0.1',record,pin,signal)).rejects.toThrow();
  }
  expect(calls).toBe(6);
  const low = { ...fresh, operators:[{ ...fresh.operators[0], operatingLamports:'50004999' }] };
  expect((await classicDirectory(low,pin,signal)).operators[0].status).toBe('Operating balance low');
  await expect(checkedClassicQuote({directory:async()=>low},'0.1',record,pin,signal)).rejects.toThrow();
  expect(calls).toBe(6);
});


test('after mint activation only a qualified operator can answer the signed challenge', async () => {
  const launchedPin = { ...pin, registry: { ...pin.registry, authority: op.operator } };
  const funded = { ...op, stakedUnits: '5000000000000' };
  const publicOp = { ...funded, operator: 'external', address: worker, endpoint: 'https://independent.example/worker',
    status: 'Available', eligible: true };
  const required: Directory = { ...list, bootstrapOperator: null, stakingMode: 'required',
    decimals: 6, tokenProgram: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', mint: worker,
    activationSupplyBaseUnits:'1000000000000000', requiredStakeBaseUnits:'5000000000000', requiredStake:'5000000',
    operators: [publicOp, funded] };
  const hosts: string[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    hosts.push(url.hostname);
    const signed = response(url.searchParams.get('challenge')!);
    return Response.json({ ...signed, classic: { ...signed.classic, registry: launchedPin.registry } });
  };
  const visible = await classicDirectory(required, launchedPin, signal);
  expect(hosts).toEqual(['hurri.cash']);
  expect(visible.operators[0].eligible).toBe(false);
  expect(visible.operators[0].status).toBe('Check on selection');
  expect(mayCheckWorker(visible, visible.operators[0])).toBe(true);
  expect(visible.operators[1].eligible).toBe(true);
  const low = { ...required, operators: [{ ...funded, stakedUnits: '4999999999999' }] };
  await expect(checkedClassicQuote({ directory: async () => low }, '1', record, launchedPin, signal)).rejects.toThrow();
  expect(hosts).toEqual(['hurri.cash']);
  const selected = { ...required, operators: [{ ...publicOp, address: record }] };
  const quote = await checkedClassicQuote({ directory: async () => selected }, '25', record, launchedPin, signal);
  expect(quote.feeLamports).toBe('75000000');
  expect(hosts).toEqual(['hurri.cash', 'independent.example']);
});
