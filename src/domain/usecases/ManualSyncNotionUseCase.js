/**
 * ManualSyncNotionUseCase
 *
 * Orchestrates the user-triggered "立即同步" action:
 *   1. Delegates the full fetch + parse + cache pipeline to NotionRepositoryImpl.
 *   2. Creates the sync timestamp HERE (per PROJECT_SPEC §六-4).
 *   3. Persists the timestamp via StorageRepositoryImpl.
 *
 * This use case is the ONLY place in the codebase that is allowed to
 * produce the lastSyncTimestamp value.
 *
 * @param {import("../../data/repositories/NotionRepositoryImpl.js").NotionRepositoryImpl} notionRepo
 * @param {import("../../data/repositories/StorageRepositoryImpl.js").StorageRepositoryImpl} storageRepo
 */
export class ManualSyncNotionUseCase {
  constructor(notionRepo, storageRepo) {
    this._notionRepo  = notionRepo;
    this._storageRepo = storageRepo;
  }

  /**
   * @param {string} token
   * @param {string} databaseId
   * @returns {Promise<{ vocab: Record<string, string[]>, syncedAt: string }>}
   */
  async execute(token, databaseId) {
    const { vocabMap, unparsedBlocks } = await this._notionRepo.syncVocab(token, databaseId);
    const syncedAt = new Date().toISOString();
    await this._storageRepo.saveLastSyncTimestamp(syncedAt);
    return { vocab: vocabMap, unparsedBlocks, syncedAt };
  }
}
