import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Auth, RequireLogin } from '../src/Auth';
import { admin, user } from './fixtures';
import { renderWithStore, type Handler } from './helpers';

const loginRoute = (who = user): Record<string, Handler> => ({ 'POST /auth/login': { body: { user: who } } });

async function fillLogin(email = 'andi@example.com', password = 'rahasia123') {
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
}

describe('Auth: login', () => {
  it('shows the login form without registration fields', () => {
    renderWithStore(<Auth />);
    expect(screen.getByRole('heading', { name: 'Welcome Back!' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Nama lengkap')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Daftar sekarang' })).toHaveAttribute('href', '#/register');
  });

  it('sends only email and password, signs the user in, welcomes them and goes to the menu', async () => {
    const { callsTo } = renderWithStore(<Auth />, loginRoute());
    await fillLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    await waitFor(() => expect(window.location.hash).toBe('#/menu'));
    expect(callsTo('POST', '/auth/login')[0].body).toEqual({ email: 'andi@example.com', password: 'rahasia123' });
    expect(screen.getByTestId('user')).toHaveTextContent('u1');
    expect(screen.getByTestId('notice')).toHaveTextContent('Selamat datang kembali, Andi Budi!');
  });

  it('does not trim or alter the password', async () => {
    const { callsTo } = renderWithStore(<Auth />, loginRoute());
    await fillLogin('andi@example.com', ' sandi dengan spasi ');
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    await waitFor(() => expect(callsTo('POST', '/auth/login')).toHaveLength(1));
    expect(callsTo('POST', '/auth/login')[0].body.password).toBe(' sandi dengan spasi ');
  });

  it('sends admins to the admin orders page', async () => {
    renderWithStore(<Auth />, loginRoute(admin));
    await fillLogin('admin@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    await waitFor(() => expect(window.location.hash).toBe('#/admin/orders'));
  });

  it('returns to the page the user was trying to open, once', async () => {
    sessionStorage.setItem('donnih-return', '/cart');
    renderWithStore(<Auth />, loginRoute());
    await fillLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    await waitFor(() => expect(window.location.hash).toBe('#/cart'));
    expect(sessionStorage.getItem('donnih-return')).toBeNull();
  });

  it('ignores an unsafe saved return route (open-redirect protection) and clears it', async () => {
    sessionStorage.setItem('donnih-return', '/admin/orders');
    renderWithStore(<Auth />, loginRoute());
    await fillLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    await waitFor(() => expect(window.location.hash).toBe('#/menu'));
    expect(sessionStorage.getItem('donnih-return')).toBeNull();
  });

  it('shows the server message on wrong credentials, stays on the page and lets the user retry', async () => {
    renderWithStore(<Auth />, { 'POST /auth/login': { status: 401, body: { error: 'Email atau password salah.' } } });
    await fillLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email atau password salah.');
    expect(screen.getByRole('button', { name: 'Masuk' })).toBeEnabled();
    expect(window.location.hash).toBe('');
    expect(screen.getByTestId('user')).not.toHaveTextContent('u1');
  });

  it('disables the form while the request is running', async () => {
    let finish: (value: { body: unknown }) => void = () => {};
    renderWithStore(<Auth />, { 'POST /auth/login': () => new Promise(resolve => { finish = resolve; }) });
    await fillLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Masuk' }));
    expect(await screen.findByRole('button', { name: 'Mohon tunggu…' })).toBeDisabled();
    expect(screen.getByLabelText('Email')).toBeDisabled();
    finish({ body: { user } });
    await waitFor(() => expect(window.location.hash).toBe('#/menu'));
  });

  it('toggles password visibility', async () => {
    renderWithStore(<Auth />);
    const field = screen.getByLabelText('Password');
    expect(field).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Tampilkan password' }));
    expect(field).toHaveAttribute('type', 'text');
    await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan password' }));
    expect(field).toHaveAttribute('type', 'password');
  });
});

describe('Auth: register', () => {
  it('shows the registration fields and a link back to login', () => {
    renderWithStore(<Auth register />);
    expect(screen.getByRole('heading', { name: /get started/ })).toBeInTheDocument();
    for (const label of ['Nama lengkap', 'Username', 'Nomor telepon', 'Email', 'Password']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'Masuk' })).toHaveAttribute('href', '#/login');
  });

  it('creates the account with trimmed text fields, signs in and welcomes the new user', async () => {
    const { callsTo } = renderWithStore(<Auth register />, { 'POST /auth/register': { status: 201, body: { user } } });
    await userEvent.type(screen.getByLabelText('Nama lengkap'), '  Andi Budi  ');
    await userEvent.type(screen.getByLabelText('Username'), 'andi_b');
    await userEvent.type(screen.getByLabelText('Nomor telepon'), '0812 3456 7890');
    await fillLogin('andi@example.com', 'rahasia123');
    await userEvent.click(screen.getByRole('button', { name: 'Buat akun' }));
    await waitFor(() => expect(window.location.hash).toBe('#/menu'));
    expect(callsTo('POST', '/auth/register')[0].body).toEqual({
      email: 'andi@example.com',
      password: 'rahasia123',
      fullname: 'Andi Budi',
      username: 'andi_b',
      phone_number: '0812 3456 7890',
    });
    expect(screen.getByTestId('notice')).toHaveTextContent('Akun berhasil dibuat. Selamat datang di Donnih!');
    expect(screen.getByTestId('user')).toHaveTextContent('u1');
  });

  it('shows the server error when the email or username is already taken', async () => {
    renderWithStore(<Auth register />, { 'POST /auth/register': { status: 409, body: { error: 'Email sudah terdaftar.' } } });
    await userEvent.type(screen.getByLabelText('Nama lengkap'), 'Andi Budi');
    await userEvent.type(screen.getByLabelText('Username'), 'andi');
    await fillLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Buat akun' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email sudah terdaftar.');
    expect(window.location.hash).toBe('');
  });
});

describe('RequireLogin', () => {
  it('points to login and register', () => {
    renderWithStore(<RequireLogin />);
    expect(screen.getByRole('link', { name: /Masuk ke akun/ })).toHaveAttribute('href', '#/login');
    expect(screen.getByRole('link', { name: /Daftar/ })).toHaveAttribute('href', '#/register');
  });

  it('remembers the page the visitor wanted so login can return there', async () => {
    window.location.hash = '#/orders/12';
    renderWithStore(<RequireLogin />);
    await userEvent.click(screen.getByRole('link', { name: /Masuk ke akun/ }));
    expect(sessionStorage.getItem('donnih-return')).toBe('/orders/12');
  });

  it('does not remember pages that are not safe return targets', async () => {
    sessionStorage.setItem('donnih-return', '/cart');
    window.location.hash = '#/admin/menus';
    renderWithStore(<RequireLogin />);
    await userEvent.click(screen.getByRole('link', { name: /Masuk ke akun/ }));
    expect(sessionStorage.getItem('donnih-return')).toBeNull();
  });
});
