import { discardPicked } from './files';

// One owner per wait. An abandoned native call can still return a cache file.
export function pickerWait(done: () => void, drop = discardPicked) {
  let active = true;
  const copies = new Set<string>();
  function finish() {
    if (!active) return;
    active = false;
    for (const uri of copies) drop(uri);
    copies.clear();
    done();
  }
  return {
    active: () => active,
    keep(uri: string) {
      if (active) copies.add(uri);
      else drop(uri);
      return active;
    },
    cancel: finish,
    finish,
  };
}
