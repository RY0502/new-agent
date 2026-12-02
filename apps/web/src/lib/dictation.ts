/**
 * Pure text processing for voice dictation: spoken commands, spacing and capitalization.
 */

type CommandKind = "break" | "punctuation";

interface SpokenCommand {
  pattern: string;
  symbol: string;
  kind: CommandKind;
}

// Longer phrases first so "new paragraph" wins over "new line" style overlaps.
const SPOKEN_COMMANDS: SpokenCommand[] = [
  { pattern: "(?:new|next) paragraph", symbol: "\n\n", kind: "break" },
  { pattern: "(?:new|next) line", symbol: "\n", kind: "break" },
  { pattern: "question mark", symbol: "?", kind: "punctuation" },
  { pattern: "exclamation (?:mark|point)", symbol: "!", kind: "punctuation" },
  { pattern: "full stop|period", symbol: ".", kind: "punctuation" },
  { pattern: "semicolon", symbol: ";", kind: "punctuation" },
  { pattern: "colon", symbol: ":", kind: "punctuation" },
  { pattern: "comma", symbol: ",", kind: "punctuation" },
];

// Punctuation the STT model may place around a spoken command ("Hello, new line. How...").
const MODEL_PUNCTUATION = "[,.;:!?]";

const COMMAND_REGEXES = SPOKEN_COMMANDS.map((command) => ({
  command,
  regex: new RegExp(`\\s*(${MODEL_PUNCTUATION}*)\\s*\\b(?:${command.pattern})\\b${MODEL_PUNCTUATION}*`, "gi"),
}));

/**
 * Replaces spoken commands ("new line", "comma", ...) with their characters and drops the
 * punctuation the STT model added around them. A sentence end (. ? !) before a line break is kept.
 */
export function applySpokenCommands(text: string): string {
  let out = text;
  for (const { command, regex } of COMMAND_REGEXES) {
    out = out.replace(regex, (_match, before: string) =>
      command.kind === "break" ? before.replace(/[,;:]/g, "") + command.symbol : `${command.symbol} `,
    );
  }
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/g, "");
}

/**
 * Upper-cases the first letter of each sentence: after . ? ! followed by whitespace, after a
 * line break, and at the very start when startsSentence is true.
 */
export function capitalizeSentences(text: string, startsSentence: boolean): string {
  const inner = text.replace(/([.!?]\s+|\n\s*)([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  return startsSentence ? inner.replace(/^(\s*)([a-z])/, (_m, ws: string, ch: string) => ws + ch.toUpperCase()) : inner;
}

/**
 * True when the next dictated word should start a new sentence.
 */
function endsSentence(text: string): boolean {
  return text.trim().length === 0 || /([.!?]\s*|\n)$/.test(text);
}

/**
 * Appends one dictated turn to the current input text.
 * - Spoken commands are applied to the turn.
 * - afterLongPause starts the turn on a new line (unless the text already ends with one).
 * - A single space separates words; none is added before punctuation or after a line break.
 */
export function appendDictation(current: string, transcript: string, afterLongPause = false): string {
  const chunk = applySpokenCommands(transcript);
  if (!chunk) return current;

  let base = current;
  if (afterLongPause && base.trim().length > 0 && !base.endsWith("\n")) {
    base = base.replace(/[ \t]+$/, "") + "\n";
  }
  const noSpace = base.length === 0 || /\s$/.test(base) || /^[\n,.;:!?]/.test(chunk);
  return base + (noSpace ? "" : " ") + capitalizeSentences(chunk, endsSentence(base));
}
