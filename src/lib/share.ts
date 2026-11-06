// Browser preview only: the "PDF" opens as a page in a new tab; backups and spreadsheets download.

export async function pdfFile(html: string, _fileName: string): Promise<string> {
  return URL.createObjectURL(new Blob([html], { type: 'text/html' }));
}

export async function shareFile(uri: string, fileName: string, _title?: string): Promise<boolean> {
  if (fileName.endsWith('.pdf')) {
    window.open(uri, '_blank');
    return true;
  }
  const a = document.createElement('a');
  a.href = uri;
  a.download = fileName;
  a.click();
  return true;
}
