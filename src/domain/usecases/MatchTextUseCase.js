/**
 * MatchTextUseCase
 *
 * Pure domain use case — zero DOM, zero I/O, zero chrome.* calls.
 *
 * Algorithm: greedy left-to-right scan with longest-key-first ordering.
 *
 *   1. All vocab keys are sorted by length (desc) once and memoised.
 *   2. The text is scanned character-by-character from left to right.
 *   3. At each position, the first key that matches (longest wins) is
 *      recorded and the cursor jumps past it.
 *   4. Unmatched characters are skipped one code-unit at a time.
 *
 * This guarantees "気がする" is matched whole before the shorter key
 * "気" can consume its first character (PROJECT_SPEC §五-3 長字串優先原則).
 *
 * Matches are always non-overlapping. Overlapping / nested matches
 * (PROJECT_SPEC §五-3 子字串嵌套) are deferred to a future phase.
 */
export class MatchTextUseCase {
  // Private memoisation fields (private class fields, Chrome 74+)
  #cachedVocabRef = null;
  #sortedKeys     = null;

  /**
   * Scan `text` and return every non-overlapping vocab occurrence.
   *
   * @param {string}                   text     - Raw text content of a DOM text node.
   * @param {Record<string, string[]>} vocabMap - Full vocab dictionary.
   * @returns {Array<{ start: number, end: number, key: string }>}
   *   Sorted by ascending `start` position, non-overlapping.
   */
  findMatches(text, vocabMap) {
    if (!text || !vocabMap) return [];

    const sortedKeys = this.#getSortedKeys(vocabMap);
    if (sortedKeys.length === 0) return [];

    const matches = [];
    let i = 0;

    while (i < text.length) {
      let found = false;
      for (const key of sortedKeys) {
        // String.prototype.startsWith is O(key.length) — no regex overhead.
        if (text.startsWith(key, i)) {
          matches.push({ start: i, end: i + key.length, key });
          i += key.length;   // jump past the match (greedy, non-overlapping)
          found = true;
          break;
        }
      }
      if (!found) i++;
    }

    return matches;
  }

  /**
   * Return the pre-sorted key list, recomputing only when `vocabMap`
   * identity changes. Content scripts pass the same object reference
   * for every text node, so the sort runs at most once per page load.
   *
   * @param {Record<string, string[]>} vocabMap
   * @returns {string[]}
   */
  #getSortedKeys(vocabMap) {
    if (this.#cachedVocabRef !== vocabMap) {
      this.#sortedKeys = Object.keys(vocabMap)
        .filter((k) => k.length > 0)
        .sort((a, b) => b.length - a.length);
      this.#cachedVocabRef = vocabMap;
    }
    return this.#sortedKeys;
  }
}
