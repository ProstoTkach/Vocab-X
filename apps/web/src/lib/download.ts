/** Gives the browser a text file to save. A byte-order mark makes spreadsheets read UTF-8. */
export function downloadText(name: string, text: string, type = 'text/tab-separated-values') {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** A file name from a title: letters and digits of any alphabet, the rest a dash. */
export function fileNameOf(title: string, ext: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'vocabx'}.${ext}`;
}
