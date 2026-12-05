// Runs the search off the main thread so the page never freezes on big accounts.
import { optimize } from './engine.js';

onmessage = (e) => {
  const t = performance.now();
  try {
    postMessage({ res: optimize(e.data), ms: performance.now() - t });
  } catch (err) {
    postMessage({ error: err.message });
  }
};
