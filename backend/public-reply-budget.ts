// Product limits for an automatic public comment. Raw code points also protect
// against a long run of half-weight punctuation in the receiving editor.
const targetWords = 45;
export const maxCodePoints = 50;

export function fitsCommentEditor(text: string): boolean {
  return !!text.trim() && [...text].length <= maxCodePoints && !/[\u0000-\u001f\u007f]/u.test(text);
}
const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
const punctuation = /^\p{P}[\uFE0E\uFE0F]?$/u;

export function fitsPublicReply(text: string): boolean {
  if (!fitsCommentEditor(text)) return false;
  let halfWords = 0;
  for (const { segment } of segments.segment(text)) {
    halfWords += punctuation.test(segment) ? 1 : 2;
  }
  return halfWords <= targetWords * 2;
}

export const shortReplyInstruction =
  `给观众的回复默认控制在${targetWords}字以内，标点算半字，实际字符最多${maxCodePoints}个。直接答当前问题，先省问候和重复说明，保留金额、时段、单位和适用条件。`;

/** Preserve every character of a verified answer, preferring sentence boundaries. */
export function publicParts(text: string): string[] {
  if (!text.trim() || /[\u0000-\u001f\u007f]/u.test(text)) return [];
  const tokens = Array.from(segments.segment(text), item => item.segment);
  const parts: string[] = [];
  for (let start = 0; start < tokens.length;) {
    let end = start, stop = start, phrase = start, units = 0, points = 0;
    while (end < tokens.length) {
      const token = tokens[end];
      units += punctuation.test(token) ? 1 : 2;
      points += [...token].length;
      if (points > maxCodePoints || units > targetWords * 2) break;
      end++;
      if (/[。！？；!?;]/u.test(token)) stop = end;
      if (/[，、,]/u.test(token)) phrase = end;
    }
    if (end === start) return [];
    if (end < tokens.length) {
      if (stop > start) end = stop;
      else if (phrase > start) end = phrase;
      else {
        // Keep a time, price, unit or ASCII product code together when it fits.
        const hard = end;
        while (end > start && /[0-9A-Za-z.:：–%-]/u.test(tokens[end - 1]) &&
          /[0-9A-Za-z.:：–%元点分度人位份折-]/u.test(tokens[end])) end--;
        if (end === start) end = hard;
      }
    }
    const part = tokens.slice(start,end).join("").trim();
    if (part) parts.push(part);
    start = end;
  }
  return parts;
}

export function publicDraftFor(question: string, candidates: unknown[]): string {
  for (const text of candidates) {
    if (typeof text === "string" && fitsPublicReply(text)) return text;
  }
  return /套餐|点菜/.test(question) ? "选套餐有口味或预算要求吗？我帮您核对合适的选项。" :
    "这个问题我帮您核对一下，确认后在直播间回复。";
}
