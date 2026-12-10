import { act, renderHook, waitFor } from '@testing-library/react';
import { isSafeReturnRoute, navigate, useAction, useQuery, useRoute } from '../src/hooks';
import { mockApi } from './helpers';

describe('isSafeReturnRoute', () => {
  it.each(['/menu', '/favorites', '/cart', '/orders', '/orders/12', '/profile'])('accepts %s', route => {
    expect(isSafeReturnRoute(route)).toBe(true);
  });

  it.each([
    '',
    '/',
    '/login',
    '/register',
    '/admin/orders',
    '/orders/abc',
    '/orders/1/extra',
    '/menu/',
    '/menu?x=1',
    '//evil.example',
    'https://evil.example/menu',
    'javascript:alert(1)',
    '/cart#x',
  ])('rejects %p so a login redirect cannot be hijacked', route => {
    expect(isSafeReturnRoute(route)).toBe(false);
  });
});

describe('navigate and useRoute', () => {
  it('defaults to /menu when there is no hash', () => {
    const { result } = renderHook(() => useRoute());
    expect(result.current).toBe('/menu');
  });

  it('reads the current hash on first render', () => {
    window.location.hash = '#/cart';
    const { result } = renderHook(() => useRoute());
    expect(result.current).toBe('/cart');
  });

  it('follows hash changes and scrolls to the top', async () => {
    const { result } = renderHook(() => useRoute());
    act(() => navigate('/orders/5'));
    await waitFor(() => expect(result.current).toBe('/orders/5'));
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it('stops listening after unmount', async () => {
    const { unmount } = renderHook(() => useRoute());
    unmount();
    (window.scrollTo as jest.Mock).mockClear();
    navigate('/profile');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});

describe('useAction', () => {
  it('is idle at first', () => {
    const { result } = renderHook(() => useAction());
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe('');
  });

  it('is busy while the action runs and idle again afterwards', async () => {
    const { result } = renderHook(() => useAction());
    let finish: () => void = () => {};
    let running: Promise<void> = Promise.resolve();
    act(() => { running = result.current.run(() => new Promise<void>(resolve => { finish = resolve; })); });
    expect(result.current.busy).toBe(true);
    await act(async () => { finish(); await running; });
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe('');
  });

  it('captures the error message and clears it on the next successful run', async () => {
    const { result } = renderHook(() => useAction());
    await act(async () => { await result.current.run(async () => { throw new Error('Gagal menyimpan'); }); });
    expect(result.current.error).toBe('Gagal menyimpan');
    expect(result.current.busy).toBe(false);
    await act(async () => { await result.current.run(async () => {}); });
    expect(result.current.error).toBe('');
  });

  it('ignores a second run while the first one is still in progress (no double submit)', async () => {
    const { result } = renderHook(() => useAction());
    const first = jest.fn(() => new Promise<void>(() => {}));
    const second = jest.fn(async () => {});
    act(() => { void result.current.run(first); });
    await act(async () => { await result.current.run(second); });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('lets callers set or clear the error manually', () => {
    const { result } = renderHook(() => useAction());
    act(() => result.current.setError('Manual'));
    expect(result.current.error).toBe('Manual');
    act(() => result.current.setError(''));
    expect(result.current.error).toBe('');
  });
});

describe('useQuery', () => {
  it('does nothing and is not loading when the path is null', () => {
    const { calls } = mockApi({});
    const { result } = renderHook(() => useQuery<string[]>(null));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it('starts loading, then exposes the data', async () => {
    mockApi({ 'GET /menus': { body: ['a', 'b'] } });
    const { result } = renderHook(() => useQuery<string[]>('/menus'));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(['a', 'b']);
    expect(result.current.error).toBe('');
  });

  it('exposes the error message when the request fails', async () => {
    mockApi({ 'GET /menus': { status: 500, body: { error: 'Server error' } } });
    const { result } = renderHook(() => useQuery<string[]>('/menus'));
    await waitFor(() => expect(result.current.error).toBe('Server error'));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it('reload() fetches again and picks up new data', async () => {
    let version = 1;
    const { calls } = mockApi({ 'GET /menus': () => ({ body: [version] }) });
    const { result } = renderHook(() => useQuery<number[]>('/menus'));
    await waitFor(() => expect(result.current.data).toEqual([1]));
    version = 2;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toEqual([2]));
    expect(calls).toHaveLength(2);
  });

  it('does not show the previous path’s data while a new path is loading', async () => {
    mockApi({
      'GET /a': { body: 'A' },
      'GET /b': () => new Promise(resolve => setTimeout(() => resolve({ body: 'B' }), 30)),
    });
    const { result, rerender } = renderHook(({ path }) => useQuery<string>(path), { initialProps: { path: '/a' } });
    await waitFor(() => expect(result.current.data).toBe('A'));
    rerender({ path: '/b' });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toBe('B'));
  });

  it('treats the same path in a different scope as a different query (e.g. another user)', async () => {
    const { calls } = mockApi({ 'GET /cart': () => ({ body: 'cart' }) });
    const { result, rerender } = renderHook(({ scope }) => useQuery<string>('/cart', 0, scope), { initialProps: { scope: 'u1' } });
    await waitFor(() => expect(result.current.data).toBe('cart'));
    rerender({ scope: 'u2' });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data).toBe('cart'));
    expect(calls).toHaveLength(2);
  });

  it('aborts the request on unmount', async () => {
    const { calls } = mockApi({ 'GET /slow': () => new Promise(() => {}) });
    const { unmount } = renderHook(() => useQuery('/slow'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].signal?.aborted).toBe(false);
    unmount();
    expect(calls[0].signal?.aborted).toBe(true);
  });

  describe('polling', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('refetches every pollMs and stops after unmount', async () => {
      const { calls } = mockApi({ 'GET /orders': { body: [] } });
      const { unmount } = renderHook(() => useQuery('/orders', 5000));
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      expect(calls).toHaveLength(1);
      await act(async () => { await jest.advanceTimersByTimeAsync(4999); });
      expect(calls).toHaveLength(1);
      await act(async () => { await jest.advanceTimersByTimeAsync(1); });
      expect(calls).toHaveLength(2);
      await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
      expect(calls).toHaveLength(3);
      unmount();
      await act(async () => { await jest.advanceTimersByTimeAsync(20000); });
      expect(calls).toHaveLength(3);
    });

    it('keeps the last data visible when a later poll fails', async () => {
      let fail = false;
      mockApi({ 'GET /orders': () => (fail ? { status: 500, body: { error: 'Sibuk' } } : { body: ['ok'] }) });
      const { result } = renderHook(() => useQuery<string[]>('/orders', 1000));
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      expect(result.current.data).toEqual(['ok']);
      fail = true;
      await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
      expect(result.current.error).toBe('Sibuk');
      expect(result.current.data).toEqual(['ok']);
    });

    it('does not poll when pollMs is 0', async () => {
      const { calls } = mockApi({ 'GET /menus': { body: [] } });
      renderHook(() => useQuery('/menus'));
      await act(async () => { await jest.advanceTimersByTimeAsync(60000); });
      expect(calls).toHaveLength(1);
    });
  });
});
