/**
 * Shared rich-text rendering utilities.
 * Used by both content.js (bundled via esbuild) and vocab.js (native ES module).
 */

export const NOTION_COLORS = {
  gray:              { fg: "#9B9A97" },
  brown:             { fg: "#64473A" },
  orange:            { fg: "#D9730D" },
  yellow:            { fg: "#DFAB01" },
  green:             { fg: "#0F7B6C" },
  blue:              { fg: "#0B6E99" },
  purple:            { fg: "#6940A5" },
  pink:              { fg: "#AD1A72" },
  red:               { fg: "#E03E3E" },
  gray_background:   { bg: "#EBECED" },
  brown_background:  { bg: "#E9E5E3" },
  orange_background: { bg: "#FAEBDD" },
  yellow_background: { bg: "#FBF3DB" },
  green_background:  { bg: "#DDEDEA" },
  blue_background:   { bg: "#DDEBF1" },
  purple_background: { bg: "#EAE4F2" },
  pink_background:   { bg: "#F4DFEB" },
  red_background:    { bg: "#FBE4E4" },
};

/**
 * Render one vocab note into `container`.
 * Handles both RichTextRun[] (new format) and plain string (old cache, backward compat).
 *
 * @param {HTMLElement}          container
 * @param {string|RichTextRun[]} note
 */
export function renderNote(container, note) {
  if (typeof note === "string") {
    container.textContent = note;
    return;
  }
  for (const run of note) {
    container.appendChild(buildRunNode(run));
  }
}

/**
 * Build a single DOM node for one RichTextRun.
 * Returns a plain TextNode when there are no active annotations.
 *
 * @param {RichTextRun} run
 * @returns {Text|HTMLSpanElement}
 */
export function buildRunNode(run) {
  const hasAnnotation =
    run.bold || run.italic || run.underline || run.strikethrough ||
    run.code || (run.color && run.color !== "default");

  if (!hasAnnotation) return document.createTextNode(run.text);

  const span = document.createElement("span");
  span.textContent = run.text;

  if (run.bold)   span.style.fontWeight = "bold";
  if (run.italic) span.style.fontStyle  = "italic";

  if (run.underline && run.strikethrough) span.style.textDecoration = "underline line-through";
  else if (run.underline)                 span.style.textDecoration = "underline";
  else if (run.strikethrough)             span.style.textDecoration = "line-through";

  if (run.code) {
    span.style.fontFamily      = "monospace";
    span.style.backgroundColor = "rgba(135,131,120,0.15)";
    span.style.borderRadius    = "3px";
    span.style.padding         = "0.1em 0.3em";
    span.style.fontSize        = "0.9em";
  }

  const colorDef = NOTION_COLORS[run.color];
  if (colorDef) {
    if (colorDef.fg) span.style.color           = colorDef.fg;
    if (colorDef.bg) span.style.backgroundColor = colorDef.bg;
  }

  return span;
}

/**
 * Extract plain text from a note (for search indexing).
 * Handles string (legacy), RichTextRun[], and VocabEntry { note, example }.
 *
 * @param {string|RichTextRun[]|VocabEntry} note
 * @returns {string}
 */
export function noteToText(note) {
  if (typeof note === "string") return note;
  if (Array.isArray(note)) return note.map((r) => r.text).join("");
  return note.note.map((r) => r.text).join("");
}
