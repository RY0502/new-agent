/**
 * Worker replacement for node:async_hooks (bundled by scripts/build-spacefast.mjs).
 *
 * LangChain/LangGraph only use AsyncLocalStorage to infer a parent RunnableConfig
 * implicitly. This shim scopes the store to the synchronous part of run(), which matches
 * LangChain's documented web behaviour: config must be passed explicitly (the agent does).
 */
export class AsyncLocalStorage<T> {
  private store: T | undefined;

  /**
   * Returns the store of the run() call currently on the stack, if any.
   */
  getStore(): T | undefined {
    return this.store;
  }

  /**
   * Runs fn with the given store, restoring the previous store afterwards.
   */
  run<R>(store: T, fn: (...args: any[]) => R, ...args: any[]): R {
    const previous = this.store;
    this.store = store;
    try {
      return fn(...args);
    } finally {
      this.store = previous;
    }
  }

  /**
   * Sets the store for the current synchronous execution.
   */
  enterWith(store: T): void {
    this.store = store;
  }

  /**
   * Clears the store.
   */
  disable(): void {
    this.store = undefined;
  }
}

export default { AsyncLocalStorage };
