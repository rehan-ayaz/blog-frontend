import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient } from "pg";

export const transactionContext = new AsyncLocalStorage<{
  client: PoolClient;
  effects: Array<() => Promise<unknown>>;
}>();

/** Defer public cache changes until the related database writes have committed. */
export async function afterCommit(effect: () => Promise<unknown>): Promise<void> {
  const transaction = transactionContext.getStore();
  if (transaction) transaction.effects.push(effect);
  else await effect();
}
