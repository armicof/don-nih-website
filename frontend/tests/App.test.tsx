import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { cartItem, cartOf, admin, menus, order, user } from './fixtures';
import { renderWithStore, type Handler } from './helpers';

function renderApp(hash: string, options: { user?: typeof user | null; routes?: Record<string, Handler> } = {}) {
  window.location.hash = hash;
  return renderWithStore(<App />, {
    'GET /menus': { body: menus.filter(menu => menu.active) },
    'GET /orders': { body: [] },
    'GET /admin/orders': { body: [] },
    ...options.routes,
  }, { user: options.user ?? null });
}

describe('App: routing and access control', () => {
  it('opens the menu by default, also for guests', async () => {
    renderApp('');
    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome, Guest!' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Masuk/ })).toHaveAttribute('href', '#/login');
  });

  it('shows "checking session" on private pages until the session is known', async () => {
    let resolveMe: (value: { body: unknown }) => void = () => {};
    renderApp('#/cart', { routes: { 'GET /auth/me': () => new Promise(resolve => { resolveMe = resolve; }) } });
    expect(screen.getByText('Memeriksa sesi…')).toBeInTheDocument();
    await act(async () => { resolveMe({ body: { user: null } }); });
    expect(await screen.findByText('Satu langkah menuju favoritmu')).toBeInTheDocument();
  });

  it.each(['#/cart', '#/favorites', '#/orders', '#/orders/7', '#/profile'])('asks guests to log in before opening %s', async hash => {
    renderApp(hash);
    expect(await screen.findByText('Satu langkah menuju favoritmu')).toBeInTheDocument();
  });

  it('shows the session error with a retry on private pages when the session check fails', async () => {
    let healthy = false;
    renderApp('#/cart', { routes: { 'GET /auth/me': () => (healthy ? { body: { user } } : { status: 500, body: { error: 'Server mati' } }) } });
    expect(await screen.findByText('Server mati')).toBeInTheDocument();
    healthy = true;
    await userEvent.click(screen.getByRole('button', { name: /Coba lagi/ }));
    expect(await screen.findByText('Keranjang masih kosong')).toBeInTheDocument();
  });

  it('keeps regular users out of admin pages', async () => {
    renderApp('#/admin/orders', { user });
    expect(await screen.findByText('Halaman khusus administrator')).toBeInTheDocument();
    expect(screen.queryByText('Kelola pesanan')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Ruang admin/ })).not.toBeInTheDocument();
  });

  it('lets admins open the admin orders page and switch between views', async () => {
    renderApp('#/admin/orders', { user: admin });
    expect(await screen.findByRole('heading', { level: 1, name: 'Kelola pesanan' })).toBeInTheDocument();
    const switcher = screen.getAllByRole('link', { name: /Tampilan pelanggan/ })[0];
    expect(switcher).toHaveAttribute('href', '#/menu');
    expect(screen.getAllByRole('link', { name: 'Kelola menu' }).length).toBeGreaterThan(0);
  });

  it('shows admins a shortcut to the admin room on customer pages', async () => {
    renderApp('#/menu', { user: admin });
    expect((await screen.findAllByRole('link', { name: /Ruang admin/ }))[0]).toHaveAttribute('href', '#/admin/orders');
  });

  it('renders the order detail route for customers and for admins', async () => {
    const customer = renderApp('#/orders/7', { user, routes: { 'GET /orders/7': { body: order() } } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Pesanan #7' })).toBeInTheDocument();
    expect(screen.queryByText('Aksi pesanan')).not.toBeInTheDocument();
    customer.unmount();
    renderApp('#/admin/orders/7', { user: admin, routes: { 'GET /orders/7': { body: order() } } });
    expect(await screen.findByText('Aksi pesanan')).toBeInTheDocument();
  });

  it('shows a not-found page for unknown routes', async () => {
    renderApp('#/tidak-ada', { user });
    expect(await screen.findByText('Halaman tidak ditemukan')).toBeInTheDocument();
  });

  it.each([['#/login', 'Welcome Back!'], ['#/register', /get started/]])('%s shows the auth page without the app shell', async (hash, heading) => {
    renderApp(hash);
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Navigasi utama' })).not.toBeInTheDocument();
  });
});

describe('App: navigation and chrome', () => {
  it.each([
    ['#/menu', 'Menu · Donnih'],
    ['#/cart', 'Keranjang · Donnih'],
    ['#/orders/7', 'Pesanan · Donnih'],
    ['#/login', 'Akun · Donnih'],
  ])('sets the document title for %s', async (hash, title) => {
    renderApp(hash, { user, routes: { 'GET /orders/7': { body: order() } } });
    await waitFor(() => expect(document.title).toBe(title));
  });

  it('marks the active link with aria-current in both navigation bars', async () => {
    renderApp('#/cart', { user });
    await screen.findByText('Keranjang masih kosong');
    const active = screen.getAllByRole('link', { current: 'page' });
    expect(active).toHaveLength(2);
    for (const link of active) expect(link).toHaveAttribute('href', '#/cart');
  });

  it('shows the cart quantity next to "Keranjang" and caps it at 99+', async () => {
    const small = renderApp('#/menu', { user, routes: { 'GET /cart': { body: cartOf(cartItem({ quantity: 2 }), cartItem({ id: 2, quantity: 1 })) } } });
    await waitFor(() => expect(screen.getAllByText('3')).toHaveLength(2));
    small.unmount();
    renderApp('#/menu', { user, routes: { 'GET /cart': { body: cartOf(cartItem({ quantity: 60 }), cartItem({ id: 2, quantity: 50 })) } } });
    // Both the sidebar and the mobile bottom bar must cap the badge.
    await waitFor(() => expect(screen.getAllByText('99+')).toHaveLength(2));
    expect(screen.queryByText('110')).not.toBeInTheDocument();
  });

  it('shows no cart badge when the cart is empty', async () => {
    renderApp('#/menu', { user });
    await screen.findByRole('heading', { level: 1, name: 'Welcome, Andi!' });
    expect(screen.queryByText('99+')).not.toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Navigasi utama' });
    expect(within(nav).getByRole('link', { name: 'Keranjang' })).toBeInTheDocument();
  });

  it('greets the logged-in user by first name in the top bar', async () => {
    renderApp('#/menu', { user });
    expect(await screen.findByRole('link', { name: 'Andi' })).toHaveAttribute('href', '#/profile');
    expect(screen.queryByRole('link', { name: /^Masuk/ })).not.toBeInTheDocument();
  });

  it('shows admin navigation in admin mode and customer navigation otherwise', async () => {
    const adminView = renderApp('#/admin/orders', { user: admin });
    const nav = await screen.findByRole('navigation', { name: 'Navigasi utama' });
    await within(nav).findByRole('link', { name: 'Topping' });
    expect(within(nav).queryByRole('link', { name: 'Favorit' })).not.toBeInTheDocument();
    adminView.unmount();
    renderApp('#/menu', { user: admin });
    const customerNav = await screen.findByRole('navigation', { name: 'Navigasi utama' });
    expect(within(customerNav).getByRole('link', { name: 'Favorit' })).toBeInTheDocument();
    expect(within(customerNav).queryByRole('link', { name: 'Topping' })).not.toBeInTheDocument();
  });

  it('shows notices as a toast that can be dismissed', async () => {
    renderApp('#/menu', { user });
    await screen.findByRole('heading', { level: 1, name: 'Welcome, Andi!' });
    act(() => { window.dispatchEvent(new Event('session-expired')); });
    // The Probe helper also prints the notice, so look inside the toast itself.
    const toast = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('.toast');
      expect(element).not.toBeNull();
      return element!;
    });
    expect(toast).toHaveTextContent('Sesi berakhir. Silakan masuk kembali.');
    await userEvent.click(within(toast).getByRole('button', { name: 'Tutup pemberitahuan' }));
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('logs the user out in the UI when the session expires', async () => {
    renderApp('#/menu', { user });
    expect(await screen.findByRole('link', { name: 'Andi' })).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('session-expired')); });
    await waitFor(() => expect(screen.getByRole('link', { name: /^Masuk/ })).toBeInTheDocument());
    expect(screen.getByTestId('user')).toHaveTextContent('guest');
  });
});
