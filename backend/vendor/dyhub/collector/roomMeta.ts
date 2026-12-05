export function parseRoomStatus(html: string): number | null {
  const clean = html.replace(/\\"/g, '"').replace(/&quot;/g, '"');
  const m =
    clean.match(/"roomStore":\{"roomInfo":\{"room":\{"id_str":"[^"]*","status":(\d+)/) ||
    clean.match(/"room":\{"id_str":"[^"]*","status":(\d+)/);
  return m ? Number(m[1]) : null;
}
