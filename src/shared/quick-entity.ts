export function deriveEntityCard(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) return '';
  const firstSentence = trimmed.match(/^[^。！？!?\r\n]*[。！？!?]?/)?.[0] || '';
  return Array.from(firstSentence).slice(0, 120).join('');
}
