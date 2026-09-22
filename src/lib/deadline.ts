export const REQUEST_TIMEOUT_MS = 10_000;

/** Bounds the whole operation even when a fetch body ignores abort. */
export async function withDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => {
        reject(new DOMException("Operation cancelled", "AbortError"));
        controller.abort();
      };
      if (parentSignal?.aborted) {
        cancel();
        return;
      }
      parentSignal?.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        reject(new DOMException("Operation timed out", "TimeoutError"));
        controller.abort();
      }, timeoutMs);
    });
    return await Promise.race([
      interrupted,
      controller.signal.aborted
        ? Promise.reject(new DOMException("Operation cancelled", "AbortError"))
        : operation(controller.signal),
    ]);
  } finally {
    clearTimeout(timer);
    if (cancel) parentSignal?.removeEventListener("abort", cancel);
    controller.abort();
  }
}
