import {limitConcurrency} from "../concurrency.js";

// Reserve each folder in the same in-flight map as repairs and installs, even before its turn.
// Take the next name only when the slot opens, so an export can move its version forward.
export function startupChecks(rereading, examine, save, tell, log) {
  const queue = [], controller = new AbortController(), serial = limitConcurrency(1);
  const {signal} = controller;
  let running;
  function enqueue(name, row) {
    const {promise, resolve} = Promise.withResolvers();
    rereading.set(name, promise);
    queue.push({name, row, resolve});
    Object.assign(row, {verification: "checking", startup: "queued", reason: null});
  }

  function promote(name) {
    const index = queue.findIndex(job => job.name === name);
    if (index > 0) queue.unshift(...queue.splice(index, 1));
  }

  async function next() {
    const {name, row, resolve} = queue.shift();
    try {
      if (signal.aborted) return;
      row.startup = "active";
      tell();
      await examine(name, signal);
    } catch (error) {
      if (!signal.aborted) {
        row.verification = "rejected";
        row.reason = "The startup check failed. The library's log says why.";
        log("Factorio client " + name + " couldn't be checked. " + error.message);
      }
    } finally {
      delete row.startup;
      rereading.delete(name);
      resolve();
      if (!signal.aborted) tell();
    }
    // A failed check can be retried as soon as the failure is visible, even on a slow disk.
    if (!signal.aborted) await save();
  }

  function start() {
    running = Promise.allSettled(Array.from({length: queue.length}, () => serial(next)));
  }

  async function close() {
    controller.abort();
    await running;
  }

  return {enqueue, promote, start, close, signal};
}
