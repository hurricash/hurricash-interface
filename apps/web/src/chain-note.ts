import {
  bytesToHex,
  hexToBytes,
  noteIdentifiers,
  pool,
  publicKey,
  type PoolId,
} from '@hurricash/sdk';
import { chainPool, poolProgram } from '@hurricash/sdk/chain';
import { encryptNote, decryptNote, parseBackup, type Backup } from './backup';
export interface ChainNote {
  format: 'hurricash-chain-note';
  version: 1;
  genesis: string;
  program: string;
  pool: PoolId;
  depositor: string;
  commitment: string;
  salt: string;
  iv: string;
  ciphertext: string;
}
const domain = (
  note: Pick<ChainNote, 'genesis' | 'program' | 'pool' | 'depositor' | 'commitment'>,
) =>
  [
    'hurricash-chain-note/1',
    note.genesis,
    note.program,
    note.pool,
    note.depositor,
    note.commitment,
  ].join('/');
export function parseChainNote(text: string): ChainNote {
  if (text.length > 4096) throw new Error('The note file is too large.');
  let n: ChainNote;
  try {
    n = JSON.parse(text);
  } catch {
    throw new Error('Choose a Hurricash note in JSON format.');
  }
  if (
    !n ||
    n.format !== 'hurricash-chain-note' ||
    n.version !== 1 ||
    n.program !== poolProgram ||
    typeof n.genesis !== 'string' ||
    typeof n.depositor !== 'string' ||
    typeof n.commitment !== 'string' ||
    !/^[a-f0-9]{96}$/.test(n.commitment)
  )
    throw new Error('Choose a Hurricash on-chain note.');
  publicKey(n.genesis);
  publicKey(n.depositor);
  pool(n.pool);
  asBackup(n);
  return n;
}
function asBackup(n: ChainNote): Backup {
  return parseBackup(
    JSON.stringify({
      format: 'hurricash-local-note',
      version: 1,
      pool: n.pool,
      salt: n.salt,
      iv: n.iv,
      ciphertext: n.ciphertext,
    }),
  );
}
export async function makeChainNote(
  genesis: string,
  id: PoolId,
  depositor: string,
  password: string,
): Promise<ChainNote> {
  publicKey(depositor);
  const { context } = await chainPool(genesis, id);
  const secret = crypto.getRandomValues(new Uint8Array(64));
  try {
    const header = {
      format: 'hurricash-chain-note' as const,
      version: 1 as const,
      genesis,
      program: poolProgram,
      pool: id,
      depositor,
      commitment: bytesToHex(noteIdentifiers(secret, context).commitment),
    };
    const b = await encryptNote(secret, id, password, domain(header));
    return { ...header, salt: b.salt, iv: b.iv, ciphertext: b.ciphertext };
  } finally {
    secret.fill(0);
  }
}
export async function openChainNote(n: ChainNote, password: string) {
  const { context } = await chainPool(n.genesis, n.pool);
  const secret = await decryptNote(asBackup(n), password, domain(n));
  const ids = noteIdentifiers(secret, context);
  if (bytesToHex(ids.commitment) !== n.commitment) {
    secret.fill(0);
    throw new Error('The note commitment does not match the backup.');
  }
  return { secret, context, nullifier: ids.nullifier, commitment: hexToBytes(n.commitment) };
}
