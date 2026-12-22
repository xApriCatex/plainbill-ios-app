// One owner per wait. An abandoned native call can still return a cache file.
export function pickerWait(drop: (uri: string) => void, done: () => void) {
  let active = true;
  const copies = new Set<string>();
  function finish() {
    if (!active) return;
    active = false;
    copies.forEach(drop);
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
