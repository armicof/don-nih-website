import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { StoreProvider, useStore } from '../src/store';
import type { User } from '../src/types';

export interface Call {
  method: string;
  /** Path without the /api prefix and without the query string, e.g. "/cart/1". */
  path: string;
  query: URLSearchParams;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  signal?: AbortSignal | null;
}
export interface Reply {
  status?: number;
  body?: unknown;
}
export type Handler = Reply | ((call: Call) => Reply | Promise<Reply>);

/**
 * Replaces global fetch with a tiny fake API. Routes are keyed as "METHOD /path".
 * Unknown routes answer 599 so a forgotten mock shows up as a visible error instead of a hang.
 */
export function mockApi(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const call: Call = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: url.pathname.replace(/^\/api/, ''),
      query: url.searchParams,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      signal: init.signal,
    };
    calls.push(call);
    const handler = routes[`${call.method} ${call.path}`];
    const reply = handler === undefined
      ? { status: 599, body: { error: `UNMOCKED ${call.method} ${call.path}` } }
      : typeof handler === 'function' ? await handler(call) : handler;
    const status = reply.status ?? 200;
    return { ok: status < 400, status, json: async () => reply.body ?? {} };
  };
  globalThis.fetch = jest.fn(impl) as unknown as typeof fetch;
  return {
    calls,
    callsTo: (method: string, path: string) => calls.filter(call => call.method === method && call.path === path),
  };
}

/** Shows store state in the DOM so component tests can assert on notices, cart and user. */
export function Probe() {
  const store = useStore();
  return <div data-testid="probe">
    <span data-testid="notice">{store.notice}</span>
    <span data-testid="user">{store.user === undefined ? 'loading' : store.user ? store.user.id : 'guest'}</span>
    <span data-testid="cart-count">{store.cart.items.length}</span>
    <span data-testid="favorites">{store.favorites.join(',')}</span>
  </div>;
}

/** Renders `ui` inside the real StoreProvider with a fake API. Pass `user` to start logged in. */
export function renderWithStore(ui: ReactElement, routes: Record<string, Handler> = {}, options: { user?: User | null } = {}) {
  const api = mockApi({
    'GET /auth/me': { body: { user: options.user ?? null } },
    'GET /cart': { body: { items: [], total: 0 } },
    'GET /favorites': { body: [] },
    ...routes,
  });
  const utils = render(<StoreProvider>{ui}<Probe /></StoreProvider>);
  return { ...utils, ...api };
}

/** Remove the non-breaking spaces Intl puts in currency strings so assertions can use plain spaces. */
export const plain = (value: string | null | undefined) => (value ?? '').replace(/ /g, ' ');
