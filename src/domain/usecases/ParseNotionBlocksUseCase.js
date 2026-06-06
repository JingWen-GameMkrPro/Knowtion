import { APP_CONFIG } from "../../config.js";
import { Vocab } from "../entities/Vocab.js";

/**
 * Pure domain use case — zero I/O, zero chrome.* calls.
 *
 * Responsibility: convert raw Notion block objects into a vocab dictionary.
 *
 * Output shape: Record<string, RichTextRun[][]>
 *   Each key maps to an array of notes; each note is an array of styled runs.
 *
 *   RichTextRun: { text, bold, italic, underline, strikethrough, code, color }
 *
 * Example:
 *   { "執拗": [ [{ text: "頑固、執拗。", bold: false, color: "default", … }] ] }
 */
export class ParseNotionBlocksUseCase {
  /**
   * @param {object[]} rawBlocks
   * @returns {Record<string, RichTextRun[][]>}
   */
  execute(rawBlocks) {
    const accumulator = new Map(); // Map<string, Vocab>

    for (const block of rawBlocks) {
      if (!APP_CONFIG.notionBlockTypes.types.includes(block.type)) continue;

      const richText = block[block.type]?.rich_text;
      const plainText = extractPlainText(richText);
      if (!plainText) continue;

      const parsed = splitByFirstDelimiter(plainText, richText, APP_CONFIG.parser.delimiters);
      if (!parsed) continue;

      const { key, runs } = parsed;

      if (accumulator.has(key)) {
        accumulator.get(key).addValue(runs);
      } else {
        accumulator.set(key, new Vocab(key, [runs]));
      }
    }

    return toRecord(accumulator);
  }
}

// ---------- private helpers (module-scoped, not exported) ----------

/**
 * Concatenate all plain_text spans in a Notion rich_text array.
 */
function extractPlainText(richTextArray) {
  if (!Array.isArray(richTextArray) || richTextArray.length === 0) return "";
  return richTextArray.map((span) => span.plain_text ?? "").join("");
}

/**
 * Find the first matching delimiter in plainText, then extract the rich text
 * runs that correspond to the value portion (everything after the delimiter).
 * Returns null when no delimiter matches.
 *
 * @param {string}   plainText
 * @param {object[]} richTextArray  - raw Notion rich_text spans
 * @param {string[]} delimiters
 * @returns {{ key: string, runs: RichTextRun[] } | null}
 */
function splitByFirstDelimiter(plainText, richTextArray, delimiters) {
  for (const delimiter of delimiters) {
    const idx = plainText.indexOf(delimiter);
    if (idx === -1) continue;

    const key = plainText.slice(0, idx).trim();
    if (key.length === 0) continue;

    let valueOffset = idx + delimiter.length;
    // skip leading spaces (mirrors the old .trim() on the plain-text value)
    while (valueOffset < plainText.length && plainText[valueOffset] === " ") {
      valueOffset++;
    }

    const runs = sliceRichText(richTextArray, valueOffset);

    // trim trailing whitespace from the last run
    if (runs.length > 0) {
      const last = runs[runs.length - 1];
      last.text = last.text.trimEnd();
      if (last.text === "") runs.pop();
    }

    if (runs.length === 0) continue;

    return { key, runs };
  }
  return null;
}

/**
 * Extract rich text runs starting at character offset `startOffset` within
 * the concatenated plain text.  The first run may be a partial slice of a
 * span when the delimiter falls in the middle of one.
 *
 * @param {object[]} richTextArray
 * @param {number}   startOffset
 * @returns {RichTextRun[]}
 */
function sliceRichText(richTextArray, startOffset) {
  const runs = [];
  let pos = 0;

  for (const span of richTextArray) {
    const text = span.plain_text ?? "";
    const spanEnd = pos + text.length;

    if (spanEnd <= startOffset) {
      pos = spanEnd;
      continue;
    }

    const sliceFrom = Math.max(0, startOffset - pos);
    const slicedText = text.slice(sliceFrom);

    if (slicedText.length > 0) {
      runs.push({
        text: slicedText,
        bold:          span.annotations?.bold          ?? false,
        italic:        span.annotations?.italic        ?? false,
        underline:     span.annotations?.underline     ?? false,
        strikethrough: span.annotations?.strikethrough ?? false,
        code:          span.annotations?.code          ?? false,
        color:         span.annotations?.color         ?? "default",
      });
    }

    pos = spanEnd;
  }

  return runs;
}

function toRecord(vocabMap) {
  const record = Object.create(null);
  for (const [key, vocab] of vocabMap) {
    record[key] = vocab.values;
  }
  return record;
}
