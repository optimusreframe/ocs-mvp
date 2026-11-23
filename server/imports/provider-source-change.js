/** Safe signal for an append-only provider snapshot that changed during a sync. */
export class ProviderSourceChangedError extends Error {
  constructor() {
    super('Provider source changed during sync; restart from a fresh checkpoint.');
    this.name = 'ProviderSourceChangedError';
    this.code = 'source_changed';
  }
}
