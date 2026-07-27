import { APP_CONFIG } from "../../config.js";
import { Vocab } from "../entities/Vocab.js";

/**
 * Pure domain use case — zero I/O, zero chrome.* calls.
 *
 * Converts raw Notion block objects into a vocab dictionary where every
 * definition note carries its own example sentence.
 *
 * Return shape:
 *   { vocabMap: Record<string, VocabEntry[]> }
 *
 *   VocabEntry = { note: RichTextRun[], example: RichTextRun[]|null }
 *   RichTextRun = { text, bold, italic, underline, strikethrough, code, color }
 *
 * Block classification:
 *   • vocabType   (e.g. "bulleted_list_item") — when it HAS a delimiter it
 *                  is parsed as a vocab entry; the current example context is
 *                  attached to that specific entry.
 *   • sourceType  (e.g. "paragraph") — if the block was not successfully parsed
 *                  as a vocab entry, it sets the example context for subsequent vocab blocks.
 *   • Any other block type resets the example context.
 *   • A type may appear in both lists.
 *
 * When `pageTitle` is supplied, it is appended as a trailing gray run on the
 * example text so the source Notion page is visible alongside the sentence.
 *
 * @param {object[]} rawBlocks
 * @param {{ vocabTypes?: string[], sourceTypes?: string[], pageTitle?: string|null }} [options]
 */
export class ParseNotionBlocksUseCase {
  execute(rawBlocks, { vocabTypes, sourceTypes, pageTitle } = {}) {
    const _vocabTypes  = vocabTypes  ?? APP_CONFIG.notionBlockTypes.types;
    const _sourceTypes = sourceTypes ?? APP_CONFIG.notionBlockSourceTypes.types;
    const _delimiters  = APP_CONFIG.parser.delimiters;

    const accumulator = new Map(); // Map<string, Vocab>
    const unparsedBlocks = [];

    /** @type {RichTextRun[]|null} */
    let currentExample = null;

    for (const block of rawBlocks) {
      const isSource = _sourceTypes.includes(block.type);
      const isVocab  = _vocabTypes.includes(block.type);

      const richText  = block[block.type]?.rich_text;
      const plainText = extractPlainText(richText);

      if (!isSource && !isVocab) {
        currentExample = null;
        continue;
      }

      if (!plainText) {
        if (isSource) currentExample = null;
        continue;
      }

      const hasDelimiter = _delimiters.some((d) => plainText.includes(d));

      let parsedAsVocab = false;

      // Vocab block with delimiter → parse as entry, embed current example
      if (isVocab && hasDelimiter) {
        const parsed = splitByFirstDelimiter(plainText, richText, _delimiters);
        if (parsed) {
          const entry = { note: parsed.runs, example: currentExample };
          if (accumulator.has(parsed.key)) {
            accumulator.get(parsed.key).addValue(entry);
          } else {
            accumulator.set(parsed.key, new Vocab(parsed.key, [entry]));
          }
          parsedAsVocab = true;
        }
      }

      // Source block → becomes example context for what follows.
      // (If a block is in BOTH lists, parsing it successfully as vocab takes precedence)
      if (isSource && !parsedAsVocab) {
        currentExample = appendSourceLabel(sliceRichText(richText, 0), pageTitle);
        continue;
      }
      
      // If it reached here, it has plainText, wasn't a source, IS a vocab block, but failed to parse.
      if (isVocab && !parsedAsVocab) {
        unparsedBlocks.push({ text: plainText, pageTitle: pageTitle });
      }

      // Stray non-matching blocks do NOT reset context
    }

    return { vocabMap: toRecord(accumulator), unparsedBlocks };
  }
}

// ---------- private helpers ----------

function extractPlainText(richTextArray) {
  if (!Array.isArray(richTextArray) || richTextArray.length === 0) return "";
  return richTextArray.map((span) => span.plain_text ?? "").join("");
}

function splitByFirstDelimiter(plainText, richTextArray, delimiters) {
  for (const delimiter of delimiters) {
    const idx = plainText.indexOf(delimiter);
    if (idx === -1) continue;

    const key = plainText.slice(0, idx).trim();
    if (key.length === 0) continue;

    let valueOffset = idx + delimiter.length;
    while (valueOffset < plainText.length && plainText[valueOffset] === " ") {
      valueOffset++;
    }

    const runs = sliceRichText(richTextArray, valueOffset);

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

function sliceRichText(richTextArray, startOffset) {
  const runs = [];
  let pos = 0;

  for (const span of richTextArray) {
    const text    = span.plain_text ?? "";
    const spanEnd = pos + text.length;

    if (spanEnd <= startOffset) { pos = spanEnd; continue; }

    const slicedText = text.slice(Math.max(0, startOffset - pos));
    if (slicedText.length > 0) {
      runs.push({
        text:          slicedText,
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

/**
 * Append the source page title as a trailing run so it renders inline with
 * the example sentence (e.g. "彼は…した。 （小説ノート）").
 *
 * @param {RichTextRun[]} runs
 * @param {string|null|undefined} pageTitle
 * @returns {RichTextRun[]}
 */
function appendSourceLabel(runs, pageTitle) {
  if (!pageTitle) return runs;
  return [
    ...runs,
    {
      text: ` （${pageTitle}）`,
      bold: false, italic: false, underline: false, strikethrough: false,
      code: false, color: "gray",
    },
  ];
}

function toRecord(vocabMap) {
  const record = Object.create(null);
  for (const [key, vocab] of vocabMap) record[key] = vocab.values;
  return record;
}
