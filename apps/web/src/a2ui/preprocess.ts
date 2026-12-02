/**
 * Prepares agent markdown that embeds A2UI tags, before it reaches the markdown parser.
 *
 * CommonMark ends a raw-HTML block at the first blank line, so multi-paragraph content
 * (or code with empty lines) inside <a2-*> tags used to spill out of its component.
 * Blank lines inside tags get a zero-width space (visually still empty, but not "blank"),
 * and <a2-code> bodies are HTML-escaped so `<`/`&` in code are not parsed as markup.
 * Unclosed tags (still streaming) are handled too.
 */

const TAG_BLOCK = /<(a2-[\w-]+|status)\b([^>]*)>([\s\S]*?)(<\/\1>|$)/gi;
const BLANK_LINE = /\n[ \t]*(?=\n)/g;
const ZWSP = "\u200b";

/**
 * Escapes text so the HTML parser yields it back verbatim as textContent.
 */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Returns the content with every A2UI tag body made safe for the markdown parser.
 */
export function protectA2uiBlocks(content: string): string {
  if (!content || !/<(a2-|status)/i.test(content)) return content;
  return content.replace(TAG_BLOCK, (_m, tag: string, attrs: string, body: string, close: string) => {
    const isCode = tag.toLowerCase() === "a2-code";
    const safeBody = (isCode ? escapeHtml(body) : body).replace(BLANK_LINE, `\n${ZWSP}`);
    return `<${tag}${attrs}>${safeBody}${close}`;
  });
}
