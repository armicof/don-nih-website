import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { StoreProvider, useStore } from '../src/store';
import { cartItem, cartOf, user } from './fixtures';
import { mockApi, type Handler } from './helpers';

const wrapper = ({ children }: { children: ReactNode }) => <StoreProvider>{children}</StoreProvider>;

function setup(routes: Record<string, Handler> = {}, loggedIn = true) {
  const api = mockApi({
    'GET /auth/me': { body: { user: loggedIn ? user : null } },
    'GET /cart': { body: cartOf(cartItem()) },
    'GET /favorites': { body: [1, 2] },
    ...routes,
  });
  const hook = renderHook(() => useStore(), { wrapper });
  return { ...api, ...hook };
}

describe('useStore', () => {
  it('throws a clear error when used outside StoreProvider', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useStore())).toThrow('StoreProvider tidak ditemukan');
    spy.mockRestore();
  });
});

describe('StoreProvider: loading the session', () => {
  it('starts with an unknown user, then resolves to a guest without loading cart or favorites', async () => {
    const { result, calls } = setup({}, false);
    expect(result.current.user).toBeUndefined();
    await waitFor(() => expect(result.current.user).toBeNull());
    expect(result.current.cart).toEqual({ items: [], total: 0 });
    expect(result.current.favorites).toEqual([]);
    expect(calls.map(call => call.path)).toEqual(['/auth/me']);
  });

  it('loads cart and favorites for a logged-in user', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.user).toEqual(user));
    await waitFor(() => expect(result.current.cart.items).toHaveLength(1));
    expect(result.current.cart.total).toBe(66000);
    await waitFor(() => expect(result.current.favorites).toEqual([1, 2]));
  });

  it('exposes an auth error and lets the app retry', async () => {
    let healthy = false;
    const { result } = setup({ 'GET /auth/me': () => (healthy ? { body: { user } } : { status: 500, body: { error: 'Server mati' } }) });
    await waitFor(() => expect(result.current.authError).toBe('Server mati'));
    healthy = true;
    act(() => result.current.retryAuth());
    await waitFor(() => expect(result.current.user).toEqual(user));
    expect(result.current.authError).toBe('');
  });
});

describe('StoreProvider: favorites', () => {
  it('adds a favorite with PUT and tells the user', async () => {
    const { result, callsTo } = setup({ 'PUT /favorites/3': { body: { ok: true } } });
    await waitFor(() => expect(result.current.favorites).toEqual([1, 2]));
    await act(async () => { await result.current.toggleFavorite(3); });
    expect(callsTo('PUT', '/favorites/3')).toHaveLength(1);
    expect(result.current.favorites).toEqual([1, 2, 3]);
    expect(result.current.notice).toBe('Menu disimpan ke favorit.');
  });

  it('removes a favorite with DELETE and tells the user', async () => {
    const { result, callsTo } = setup({ 'DELETE /favorites/2': { body: { ok: true } } });
    await waitFor(() => expect(result.current.favorites).toEqual([1, 2]));
    await act(async () => { await result.current.toggleFavorite(2); });
    expect(callsTo('DELETE', '/favorites/2')).toHaveLength(1);
    expect(result.current.favorites).toEqual([1]);
    expect(result.current.notice).toBe('Menu dihapus dari favorit.');
  });

  it('leaves favorites unchanged when the request fails, and allows trying again', async () => {
    let fail = true;
    const { result } = setup({ 'PUT /favorites/3': () => (fail ? { status: 500, body: { error: 'Gagal' } } : { body: { ok: true } }) });
    await waitFor(() => expect(result.current.favorites).toEqual([1, 2]));
    await act(async () => { await expect(result.current.toggleFavorite(3)).rejects.toThrow('Gagal'); });
    expect(result.current.favorites).toEqual([1, 2]);
    expect(result.current.notice).toBe('');
    fail = false;
    await act(async () => { await result.current.toggleFavorite(3); });
    expect(result.current.favorites).toEqual([1, 2, 3]);
  });

  it('ignores a second toggle while one is in flight', async () => {
    let release: () => void = () => {};
    const { result, callsTo } = setup({ 'PUT /favorites/3': () => new Promise(resolve => { release = () => resolve({ body: { ok: true } }); }) });
    await waitFor(() => expect(result.current.favorites).toEqual([1, 2]));
    let first: Promise<void> = Promise.resolve();
    act(() => { first = result.current.toggleFavorite(3); });
    await act(async () => { await result.current.toggleFavorite(3); });
    expect(callsTo('PUT', '/favorites/3')).toHaveLength(1);
    await act(async () => { release(); await first; });
    expect(result.current.favorites).toEqual([1, 2, 3]);
  });

  it('does nothing for guests', async () => {
    const { result, calls } = setup({}, false);
    await waitFor(() => expect(result.current.user).toBeNull());
    await act(async () => { await result.current.toggleFavorite(3); });
    expect(calls.filter(call => call.path.startsWith('/favorites'))).toHaveLength(0);
  });

  it('refreshFavorites reloads the list from the server', async () => {
    let list = [1];
    const { result } = setup({ 'GET /favorites': () => ({ body: list }) });
    await waitFor(() => expect(result.current.favorites).toEqual([1]));
    list = [1, 5];
    act(() => result.current.refreshFavorites());
    await waitFor(() => expect(result.current.favorites).toEqual([1, 5]));
  });
});

describe('StoreProvider: cart', () => {
  it('acceptCart replaces the cart without another request and forgets the pending checkout key', async () => {
    const { result, callsTo } = setup();
    await waitFor(() => expect(result.current.cart.items).toHaveLength(1));
    sessionStorage.setItem(`donnih-checkout-${user.id}`, '{"key":"abc"}');
    act(() => result.current.acceptCart(cartOf(cartItem({ id: 2, quantity: 1, total: 33000 }), cartItem({ id: 3, quantity: 1, total: 33000 }))));
    expect(result.current.cart.items.map(item => item.id)).toEqual([2, 3]);
    expect(result.current.cart.total).toBe(66000);
    expect(sessionStorage.getItem(`donnih-checkout-${user.id}`)).toBeNull();
    expect(callsTo('GET', '/cart')).toHaveLength(1);
  });

  it('refreshCart drops the local override and reloads from the server', async () => {
    const { result, callsTo } = setup();
    await waitFor(() => expect(result.current.cart.items).toHaveLength(1));
    act(() => result.current.acceptCart({ items: [], total: 0 }));
    expect(result.current.cart.items).toHaveLength(0);
    act(() => result.current.refreshCart());
    await waitFor(() => expect(result.current.cart.items).toHaveLength(1));
    expect(callsTo('GET', '/cart')).toHaveLength(2);
  });

  it('ignores acceptCart when nobody is logged in', async () => {
    const { result } = setup({}, false);
    await waitFor(() => expect(result.current.user).toBeNull());
    act(() => result.current.acceptCart(cartOf(cartItem())));
    expect(result.current.cart).toEqual({ items: [], total: 0 });
  });
});

describe('StoreProvider: user changes', () => {
  it('setUser(null) logs out and empties the cart and favorites', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.cart.items).toHaveLength(1));
    act(() => result.current.setUser(null));
    expect(result.current.user).toBeNull();
    expect(result.current.cart).toEqual({ items: [], total: 0 });
    expect(result.current.favorites).toEqual([]);
  });

  it('switching to a different user discards the previous user’s local cart override', async () => {
    const other = { ...user, id: 'u2' };
    const { result } = setup({ 'GET /cart': () => ({ body: { items: [], total: 0 } }) });
    await waitFor(() => expect(result.current.user).toEqual(user));
    act(() => result.current.acceptCart(cartOf(cartItem())));
    expect(result.current.cart.items).toHaveLength(1);
    act(() => result.current.setUser(other));
    expect(result.current.cart.items).toHaveLength(0);
  });

  it('an expired session (event from api) logs out and shows a notice', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.user).toEqual(user));
    act(() => { window.dispatchEvent(new Event('session-expired')); });
    expect(result.current.user).toBeNull();
    expect(result.current.cart.items).toHaveLength(0);
    expect(result.current.notice).toBe('Sesi berakhir. Silakan masuk kembali.');
  });
});

describe('StoreProvider: notices', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('disappear by themselves after 6.5 seconds', async () => {
    const { result } = setup({}, false);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    act(() => result.current.notify('Halo'));
    expect(result.current.notice).toBe('Halo');
    act(() => { jest.advanceTimersByTime(6499); });
    expect(result.current.notice).toBe('Halo');
    act(() => { jest.advanceTimersByTime(1); });
    expect(result.current.notice).toBe('');
  });

  it('a newer notice restarts the timer and dismissNotice clears it immediately', async () => {
    const { result } = setup({}, false);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    act(() => result.current.notify('Satu'));
    act(() => { jest.advanceTimersByTime(5000); });
    act(() => result.current.notify('Dua'));
    act(() => { jest.advanceTimersByTime(5000); });
    expect(result.current.notice).toBe('Dua');
    act(() => result.current.dismissNotice());
    expect(result.current.notice).toBe('');
  });
});
