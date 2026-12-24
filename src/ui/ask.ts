// Browser preview only: the browser's own boxes stand in for the phone's alerts and action sheets.

export async function confirm(title: string, message: string, _ok: string, _destructive = false, _cancel = 'Cancel'): Promise<boolean> {
  return window.confirm(`${title}\n\n${message}`);
}

/** Asks for a line of text. Null when cancelled; '' for [without], or when the box is left empty. */
export async function askText(title: string, message: string, _ok: string, _without: string): Promise<string | null> {
  const typed = window.prompt(`${title}\n\n${message}`);
  return typed === null ? null : typed.trim();
}

export function notify(title: string, message?: string) {
  window.alert(message ? `${title}\n\n${message}` : title);
}

export async function choose(options: string[], _destructiveIndex?: number, title?: string): Promise<number> {
  const typed = window.prompt(`${title ? `${title}\n` : ''}${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}\n\nType a number:`);
  const n = Number(typed);
  return Number.isInteger(n) && n >= 1 && n <= options.length ? n - 1 : -1;
}
