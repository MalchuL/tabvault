const MAX_TOOLTIP_TEXT = 160;

/**
 * Bound tooltip text while keeping the URL origin and the first search match in view.
 * @param {string} text - Raw page title or URL.
 * @param {RegExp | undefined} search - The popup's literal search pattern.
 * @param {boolean} isUrl - Whether to retain a URL scheme and authority before a distant match.
 * @returns {string} Display text, with ellipses for omitted ranges.
 */
export function openTabTooltipText(
  text: string,
  search: RegExp | undefined,
  isUrl: boolean
): string {
  if (text.length <= MAX_TOOLTIP_TEXT) return text;

  const match = search?.exec(text);
  let start = 0;
  let prefix = "";
  if (match && match.index + match[0].length >= MAX_TOOLTIP_TEXT) {
    const origin = isUrl
      ? text.match(/^[a-z][\w+.-]*:(?:\/\/[^/?#]*)?/i)?.[0]
      : undefined;
    // Reserve room for the match when the origin itself is unusually long.
    prefix = origin?.slice(0, MAX_TOOLTIP_TEXT / 2) ?? "";
    start = Math.max(0, match.index - 8);
    if (start > prefix.length) prefix += "…";
    else {
      prefix = "";
      start = 0;
    }
  }

  const end = start + MAX_TOOLTIP_TEXT - prefix.length;
  return end < text.length
    ? prefix + text.slice(start, end - 1).replace(/[\uD800-\uDBFF]$/, "") + "…"
    : prefix + text.slice(start);
}
