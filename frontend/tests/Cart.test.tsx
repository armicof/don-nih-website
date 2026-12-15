import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Cart } from '../src/Cart';
import { cartItem, cartOf, user } from './fixtures';
import { plain, renderWithStore, type Handler } from './helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const americano = cartItem({ id: 1, name: 'Americano', quantity: 2, unit_price: 33000, total: 66000 });
const pancake = cartItem({ id: 2, menu_id: 3, name: 'Pancake', quantity: 1, unit_price: 30000, total: 30000, toppings: [] });

function renderCart(routes: Record<string, Handler> = {}, items = [americano, pancake]) {
  return renderWithStore(<Cart />, { 'GET /cart': { body: cartOf(...items) }, ...routes }, { user });
}
const checkoutButton = () => screen.getByRole('button', { name: /Lanjut checkout/ });

describe('Cart: display', () => {
  it('shows an empty state with a link to the menu when there is nothing in the cart', async () => {
    renderCart({}, []);
    expect(await screen.findByText('Keranjang masih kosong')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Jelajahi menu/ })).toHaveAttribute('href', '#/menu');
  });

  it('lists items with toppings, unit price, line total and the grand total', async () => {
    renderCart();
    expect(await screen.findByRole('heading', { name: 'Americano' })).toBeInTheDocument();
    expect(screen.getByText('Large · Cold · Espresso Shot')).toBeInTheDocument();
    expect(screen.getByText(/Rp\s33\.000 \/ item/)).toBeInTheDocument();
    expect(screen.getByText(/Rp\s66\.000/)).toBeInTheDocument();
    expect(plain(screen.getAllByText(/Rp\s96\.000/)[0].textContent)).toBe('Rp 96.000');
  });

  it('counts the total quantity in the badge', async () => {
    renderCart();
    const heading = await screen.findByRole('heading', { name: /Pilihanmu/ });
    expect(within(heading).getByText('3')).toBeInTheDocument();
  });

  it('shows cash-only payment information', async () => {
    renderCart();
    expect(await screen.findByText('Tunai di kasir')).toBeInTheDocument();
    expect(screen.getByText('CASH · PENDING')).toBeInTheDocument();
  });

  it('shows the error from the server with a retry button', async () => {
    renderCart({ 'GET /cart': { status: 500, body: { error: 'Keranjang gagal dimuat' } } });
    expect(await screen.findByText('Keranjang gagal dimuat')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Coba lagi/ })).toBeInTheDocument();
    expect(checkoutButton()).toBeDisabled();
  });
});

describe('Cart: changing items', () => {
  it('increases the quantity with PATCH and shows the server’s new totals', async () => {
    const updated = cartOf({ ...americano, quantity: 3, total: 99000 }, pancake);
    const { callsTo } = renderCart({ 'PATCH /cart/1': { body: updated } });
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah jumlah Americano' }));
    await waitFor(() => expect(screen.getByLabelText('Jumlah Americano')).toHaveTextContent('3'));
    expect(callsTo('PATCH', '/cart/1')[0].body).toEqual({ quantity: 3 });
    expect(screen.getAllByText(/Rp\s129\.000/).length).toBeGreaterThan(0);
  });

  it('decreases the quantity, but not below 1', async () => {
    const { callsTo } = renderCart({ 'PATCH /cart/1': { body: cartOf({ ...americano, quantity: 1, total: 33000 }, pancake) } });
    expect(await screen.findByRole('button', { name: 'Kurangi jumlah Pancake' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Kurangi jumlah Americano' }));
    await waitFor(() => expect(screen.getByLabelText('Jumlah Americano')).toHaveTextContent('1'));
    expect(callsTo('PATCH', '/cart/1')[0].body).toEqual({ quantity: 1 });
    expect(screen.getByRole('button', { name: 'Kurangi jumlah Americano' })).toBeDisabled();
  });

  it('cannot go above 99', async () => {
    renderCart({}, [{ ...americano, quantity: 99 }]);
    expect(await screen.findByRole('button', { name: 'Tambah jumlah Americano' })).toBeDisabled();
  });

  it('removes an item with DELETE', async () => {
    const { callsTo } = renderCart({ 'DELETE /cart/2': { body: cartOf(americano) } });
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus Pancake' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Pancake' })).not.toBeInTheDocument());
    expect(callsTo('DELETE', '/cart/2')).toHaveLength(1);
    expect(callsTo('DELETE', '/cart/2')[0].body).toEqual({});
  });

  it('shows the server error when a change is rejected and keeps the cart as it was', async () => {
    renderCart({ 'PATCH /cart/1': { status: 400, body: { error: 'Jumlah tidak valid' } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah jumlah Americano' }));
    expect(await screen.findByText('Jumlah tidak valid')).toBeInTheDocument();
    expect(screen.getByLabelText('Jumlah Americano')).toHaveTextContent('2');
  });
});

describe('Cart: unavailable items', () => {
  const gone = { ...pancake, available: false };

  it('warns about the item, blocks adding more of it and blocks checkout', async () => {
    renderCart({}, [americano, gone]);
    expect(await screen.findByText('Tidak tersedia. Hapus untuk melanjutkan.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tambah jumlah Pancake' })).toBeDisabled();
    expect(checkoutButton()).toBeDisabled();
  });

  it('allows checkout again after the unavailable item is removed', async () => {
    renderCart({ 'DELETE /cart/2': { body: cartOf(americano) } }, [americano, gone]);
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus Pancake' }));
    await waitFor(() => expect(checkoutButton()).toBeEnabled());
  });
});

describe('Cart: promo codes', () => {
  it('validates a promo, shows the discount and sends the code at checkout', async () => {
    const { callsTo } = renderCart({
      'POST /vouchers/validate': { body: { code: 'HEMAT10', subtotal: 96000, discount: 9600, total: 86400 } },
      'POST /orders': { status: 201, body: { id: 5 } },
    });
    await screen.findByRole('heading', { name: 'Ringkasan pesanan' });
    await userEvent.type(screen.getByLabelText('Kode promo'), 'hemat10');
    await userEvent.click(screen.getByRole('button', { name: 'Pakai' }));

    expect(await screen.findByText(/Kode promo berhasil digunakan/)).toBeInTheDocument();
    expect(callsTo('POST', '/vouchers/validate')[0].body).toEqual({ code: 'hemat10' });
    expect(screen.getByText('Potongan promo')).toBeInTheDocument();
    expect(screen.getByText(/−\s*Rp\s9\.600/)).toBeInTheDocument();
    expect(screen.getByText(/Rp\s86\.400/)).toBeInTheDocument();

    await userEvent.click(checkoutButton());
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    await waitFor(() => expect(callsTo('POST', '/orders')).toHaveLength(1));
    expect(callsTo('POST', '/orders')[0].body).toMatchObject({ voucher_code: 'HEMAT10' });
  });

  it('shows the server rejection and does not apply a discount for an invalid code', async () => {
    const { callsTo } = renderCart({
      'POST /vouchers/validate': { status: 400, body: { error: 'Kode promo tidak valid atau tidak aktif.' } },
    });
    await screen.findByRole('heading', { name: 'Ringkasan pesanan' });
    await userEvent.type(screen.getByLabelText('Kode promo'), 'SALAH');
    await userEvent.click(screen.getByRole('button', { name: 'Pakai' }));

    expect(await screen.findByText('Kode promo tidak valid atau tidak aktif.')).toBeInTheDocument();
    expect(callsTo('POST', '/vouchers/validate')).toHaveLength(1);
    expect(screen.queryByText('Potongan promo')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Rp\s96\.000/).length).toBeGreaterThan(0);
  });
});

describe('Cart: checkout', () => {
  const created = { status: 201, body: { id: 5 } };

  it('asks for confirmation first and can be cancelled without ordering', async () => {
    const { callsTo } = renderCart();
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    const dialog = screen.getByRole('dialog', { name: 'Konfirmasi pesanan' });
    expect(within(dialog).getByText('2× Americano')).toBeInTheDocument();
    expect(within(dialog).getByText('1× Pancake')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Periksa lagi' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(callsTo('POST', '/orders')).toHaveLength(0);
  });

  it('places the order with a UUID idempotency key, then clears the cart, notifies and opens the order', async () => {
    let ordered = false; // like the real server: the cart is empty once the order exists
    const { callsTo } = renderCart({
      'GET /cart': () => ({ body: ordered ? cartOf() : cartOf(americano, pancake) }),
      'POST /orders': () => { ordered = true; return created; },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    await waitFor(() => expect(window.location.hash).toBe('#/orders/5'));
    const [call] = callsTo('POST', '/orders');
    expect(Object.keys(call.body)).toEqual(['idempotency_key']);
    expect(call.body.idempotency_key).toMatch(UUID);
    expect(screen.getByTestId('notice')).toHaveTextContent('Pesanan #5 berhasil dibuat. Silakan bayar di kasir.');
    await waitFor(() => expect(screen.getByTestId('cart-count')).toHaveTextContent('0'));
  });

  it('reuses the same key when retrying after a failed attempt, so no duplicate order is possible', async () => {
    let attempt = 0;
    const { callsTo } = renderCart({ 'POST /orders': () => (++attempt === 1 ? { status: 503, body: { error: 'Jaringan putus' } } : created) });
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    expect(await screen.findByText('Jaringan putus')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Coba kirim lagi' }));
    await waitFor(() => expect(window.location.hash).toBe('#/orders/5'));
    const [first, second] = callsTo('POST', '/orders');
    expect(second.body.idempotency_key).toBe(first.body.idempotency_key);
  });

  it('keeps the key across a page reload while the cart is unchanged (sessionStorage)', async () => {
    const failing = { 'POST /orders': { status: 503, body: { error: 'Jaringan putus' } } };
    const first = renderCart(failing);
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    await screen.findByText('Jaringan putus');
    const firstKey = first.callsTo('POST', '/orders')[0].body.idempotency_key;
    first.unmount();

    const second = renderCart({ 'POST /orders': created });
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    await waitFor(() => expect(second.callsTo('POST', '/orders')).toHaveLength(1));
    expect(second.callsTo('POST', '/orders')[0].body.idempotency_key).toBe(firstKey);
  });

  it('uses a new key when the cart changed since the failed attempt', async () => {
    let attempt = 0;
    const { callsTo } = renderCart({
      'POST /orders': () => (++attempt === 1 ? { status: 503, body: { error: 'Jaringan putus' } } : created),
      'PATCH /cart/1': { body: cartOf({ ...americano, quantity: 3, total: 99000 }, pancake) },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    await screen.findByText('Jaringan putus');
    await userEvent.click(screen.getByRole('button', { name: 'Periksa lagi' }));
    await userEvent.click(screen.getByRole('button', { name: 'Tambah jumlah Americano' }));
    await waitFor(() => expect(screen.getByLabelText('Jumlah Americano')).toHaveTextContent('3'));
    await userEvent.click(screen.getByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: /Buat pesanan|Coba kirim lagi/ }));
    await waitFor(() => expect(callsTo('POST', '/orders')).toHaveLength(2));
    const [first, second] = callsTo('POST', '/orders');
    expect(second.body.idempotency_key).not.toBe(first.body.idempotency_key);
  });

  it('shows the server error in the dialog and explains the retry', async () => {
    renderCart({ 'POST /orders': { status: 409, body: { error: 'Menu tidak tersedia' } } });
    await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
    const dialog = screen.getByRole('dialog', { name: 'Konfirmasi pesanan' });
    expect(await within(dialog).findByText('Menu tidak tersedia')).toBeInTheDocument();
    expect(within(dialog).getByText(/Kunci pesanan tetap sama/)).toBeInTheDocument();
    expect(window.location.hash).not.toBe('#/orders/5');
  });

  describe('key generation without crypto.randomUUID', () => {
    const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    afterEach(() => {
      if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
      jest.restoreAllMocks();
    });
    const stubCrypto = (value: unknown) => Object.defineProperty(globalThis, 'crypto', { value, configurable: true });

    it('falls back to getRandomValues and still produces a valid version 4 UUID', async () => {
      stubCrypto({ getRandomValues: (bytes: Uint8Array) => bytes.fill(255) });
      const { callsTo } = renderCart({ 'POST /orders': created });
      await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
      await waitFor(() => expect(callsTo('POST', '/orders')).toHaveLength(1));
      expect(callsTo('POST', '/orders')[0].body.idempotency_key).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    });

    it('falls back to Math.random as a last resort', async () => {
      stubCrypto({});
      jest.spyOn(Math, 'random').mockReturnValue(0);
      const { callsTo } = renderCart({ 'POST /orders': created });
      await userEvent.click(await screen.findByRole('button', { name: /Lanjut checkout/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Buat pesanan' }));
      await waitFor(() => expect(callsTo('POST', '/orders')).toHaveLength(1));
      expect(callsTo('POST', '/orders')[0].body.idempotency_key).toBe('00000000-0000-4000-8000-000000000000');
    });
  });
});
