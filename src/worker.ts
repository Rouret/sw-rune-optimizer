// Runs the search off the main thread so the page never freezes on big accounts.
import { optimize, useWasm } from './optimizer.ts';
import wasmUrl from '../rust/target/wasm32-unknown-unknown/release/sw_optimizer.wasm?url';

const ready = fetch(wasmUrl).then((r) => r.arrayBuffer()).then((b) => WebAssembly.instantiate(b)).then((r) => useWasm(r.instance));

onmessage = async (e) => {
  const t = performance.now();
  try {
    await ready;
    postMessage({ res: optimize(e.data), ms: performance.now() - t });
  } catch (err) {
    postMessage({ error: (err as Error).message });
  }
};
