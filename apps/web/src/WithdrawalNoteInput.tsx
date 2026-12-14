import { useEffect, useRef, useState } from 'react';
import { readBearerNote } from '@hurricash/sdk/bearer-note';
import type { PoolId } from '@hurricash/sdk';
import { parseChainNote } from './chain-note';

export interface WithdrawalNote {
  backup: string;
  pool: PoolId;
  commitment: string;
  genesis: string;
  encrypted: boolean;
}

export function WithdrawalNoteInput({ genesis, onNote }: {
  genesis: string;
  onNote: (note: WithdrawalNote | null) => void;
}) {
  const [pasted, setPasted] = useState('');
  const [filename, setFilename] = useState('');
  const [feedback, setFeedback] = useState('');
  const revision = useRef(0);
  useEffect(() => () => { revision.current++; }, []);

  async function inspect(input: string | File) {
    const call = ++revision.current;
    onNote(null);
    setFeedback('');
    setPasted(typeof input === 'string' ? input : '');
    setFilename(typeof input === 'string' ? '' : input.name);
    if (input === '') return;
    try {
      if (typeof input !== 'string' && input.size > 4096) throw Error();
      const raw = typeof input === 'string' ? input : await input.text();
      if (raw.length > 4096) throw Error();
      const backup = raw.replace(/\r?\n$/, '');
      const encrypted = backup.trimStart().startsWith('{');
      const { pool, commitment, genesis: noteGenesis } = encrypted
        ? parseChainNote(backup)
        : await readBearerNote(backup);
      if (call !== revision.current) return;
      if (noteGenesis !== genesis) {
        setFeedback('This note belongs to a different network. Open the pool where you made the deposit.');
        return;
      }
      onNote({ backup, pool, commitment, genesis: noteGenesis, encrypted });
      setFeedback(`${encrypted ? 'Encrypted backup' : 'Withdrawal note'} for the ${pool} SOL pool.`);
    } catch {
      if (call === revision.current) setFeedback('Could not read this note. Paste the complete withdrawal note or choose its original file.');
    }
  }

  return <>
    <label>Withdrawal note
      <input type="password" value={pasted} autoComplete="off" autoCapitalize="none" autoCorrect="off"
        spellCheck={false} maxLength={4097} placeholder="Paste your withdrawal note"
        onChange={e => void inspect(e.target.value)} />
    </label>
    <label className="backup-picker">
      <span>Choose note file</span>
      <span>{filename || 'TXT or encrypted JSON'}</span>
      <input aria-label="Note backup file" type="file" accept=".txt,.json,text/plain,application/json"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void inspect(file);
        }} />
    </label>
    {feedback && <p className="field-note" role="status">{feedback}</p>}
  </>;
}
