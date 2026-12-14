import { proveWithdrawal, loadProverArtifacts, verifyWithdrawal } from '@hurricash/classic/prover';
import { openClassicNote } from '@hurricash/classic';
import wasm from '@hurricash/classic/artifacts/semaphore-16.wasm?url';
import zkey from '@hurricash/classic/artifacts/semaphore-16.zkey?url';

self.onmessage = async ({ data }) => {
  try {
    const artifacts = await loadProverArtifacts({ wasm, zkey });
    const result = await proveWithdrawal(data.note, data.leaves, data.terms, artifacts);
    const opened = await openClassicNote(data.note);
    opened.secret.fill(0);
    if (!(await verifyWithdrawal(opened.context, data.terms, result)))
      throw Error('Invalid withdrawal proof.');
    self.postMessage({ result });
  } catch {
    self.postMessage({
      error: 'The proof could not be generated or verified. Check the note, pool and proving files.',
    });
  }
};
