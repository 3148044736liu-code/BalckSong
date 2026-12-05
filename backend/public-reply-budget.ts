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
