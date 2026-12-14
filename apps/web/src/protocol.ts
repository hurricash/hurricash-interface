export function operationError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') return 'This browser has run out of storage.';
    return 'Your browser could not access the file or device storage. Please try again.';
  }
  return error instanceof Error ? error.message : 'The operation failed. Please try again.';
}
