import { ApiError, api, dateTime, errorMessage, money, uploadImage } from '../src/api';
import { mockApi, plain } from './helpers';

function respond(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body };
}
function fetchMock() {
  return globalThis.fetch as jest.Mock;
}

describe('ApiError and errorMessage', () => {
  it('keeps the HTTP status next to the message', () => {
    const error = new ApiError('Gagal', 418);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Gagal');
    expect(error.status).toBe(418);
  });

  it('uses the message of real errors and a friendly fallback for anything else', () => {
    expect(errorMessage(new Error('Boom'))).toBe('Boom');
    expect(errorMessage(new ApiError('Dari server', 400))).toBe('Dari server');
    for (const value of [undefined, null, 'teks', 42, { message: 'bukan Error' }]) {
      expect(errorMessage(value)).toBe('Terjadi kesalahan. Silakan coba lagi.');
    }
  });
});

describe('money', () => {
  it('formats whole Rupiah with Indonesian separators and no decimals', () => {
    expect(plain(money(25000))).toBe('Rp 25.000');
    expect(plain(money(1500000))).toBe('Rp 1.500.000');
    expect(plain(money(0))).toBe('Rp 0');
  });

  it('rounds instead of showing fractions', () => {
    expect(plain(money(12345.4))).toBe('Rp 12.345');
    expect(plain(money(12345.6))).toBe('Rp 12.346');
  });
});

describe('dateTime', () => {
  it('treats timestamps without an offset as UTC', () => {
    const utc = dateTime('2026-12-09T12:00:00Z');
    expect(dateTime('2026-12-09 12:00:00')).toBe(utc);
    expect(dateTime('2026-12-09T12:00:00')).toBe(utc);
    expect(dateTime('2026-12-09T12:00:00+00:00')).toBe(utc);
  });

  it('respects an explicit offset', () => {
    expect(dateTime('2026-12-09T19:00:00+07:00')).toBe(dateTime('2026-12-09T12:00:00Z'));
    expect(dateTime('2026-12-09T19:00:00+0700')).toBe(dateTime('2026-12-09T12:00:00Z'));
  });

  it('formats in Indonesian with day, short month, year and time', () => {
    const formatted = dateTime('2026-12-09T12:00:00Z');
    expect(formatted).toMatch(/9 Des 2026/);
    expect(formatted).toMatch(/19[.:]00/); // 12:00 UTC is 19:00 in the Asia/Jakarta test time zone
  });

  it('converts UTC timestamps to local time, and does not shift timestamps that already carry an offset twice', () => {
    expect(dateTime('2026-12-09 12:00:00')).toMatch(/19[.:]00/);
    expect(dateTime('2026-12-09T19:00:00+07:00')).toMatch(/19[.:]00/);
  });

  it('returns the original text when it is not a date', () => {
    expect(dateTime('bukan tanggal')).toBe('bukan tanggal');
    expect(dateTime('')).toBe('');
  });
});

describe('api()', () => {
  it('sends GET requests without body or mutation headers', async () => {
    fetchMock().mockResolvedValue(respond(200, [{ id: 1 }]));
    await expect(api('/menus')).resolves.toEqual([{ id: 1 }]);
    expect(fetchMock()).toHaveBeenCalledWith('/api/menus', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      body: undefined,
      signal: undefined,
    });
  });

  it('sends mutations as JSON with the anti-CSRF header', async () => {
    fetchMock().mockResolvedValue(respond(201, { ok: true }));
    await api('/cart', 'POST', { menu_id: 1 });
    const [url, init] = fetchMock().mock.calls[0];
    expect(url).toBe('/api/cart');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'donnih-web',
    });
    expect(JSON.parse(init.body)).toEqual({ menu_id: 1 });
  });

  it('sends an empty object when a mutation has no payload', async () => {
    fetchMock().mockResolvedValue(respond(200, { ok: true }));
    await api('/favorites/3', 'DELETE');
    expect(fetchMock().mock.calls[0][1].body).toBe('{}');
  });

  it('passes the abort signal to fetch', async () => {
    fetchMock().mockResolvedValue(respond(200, {}));
    const controller = new AbortController();
    await api('/menus', 'GET', undefined, controller.signal);
    expect(fetchMock().mock.calls[0][1].signal).toBe(controller.signal);
  });

  it('turns network failures into an ApiError with status 0', async () => {
    fetchMock().mockRejectedValue(new TypeError('Failed to fetch'));
    const error = (await api('/menus').catch(e => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.message).toMatch(/Tidak dapat terhubung ke server/);
  });

  it('rethrows aborts untouched so callers can ignore them', async () => {
    const abort = new DOMException('The user aborted a request.', 'AbortError');
    fetchMock().mockRejectedValue(abort);
    await expect(api('/menus')).rejects.toBe(abort);
  });

  it('uses the server error message and status for failed responses', async () => {
    fetchMock().mockResolvedValue(respond(409, { error: 'Stok habis' }));
    const error = (await api('/orders', 'POST', {}).catch(e => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe('Stok habis');
    expect(error.status).toBe(409);
  });

  it('falls back to a generic message when the error body is empty or not JSON', async () => {
    fetchMock().mockResolvedValueOnce(respond(500, {}));
    fetchMock().mockResolvedValueOnce({ ok: false, status: 502, json: async () => { throw new SyntaxError('bad json'); } });
    await expect(api('/menus')).rejects.toThrow('Permintaan gagal (500). Silakan coba lagi.');
    await expect(api('/menus')).rejects.toThrow('Permintaan gagal (502). Silakan coba lagi.');
  });

  it('rejects a successful response whose body is not JSON', async () => {
    fetchMock().mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } });
    const error = (await api('/menus').catch(e => e)) as ApiError;
    expect(error.message).toBe('Respons server tidak valid. Silakan coba lagi.');
    expect(error.status).toBe(200);
  });

  describe('expired sessions', () => {
    it('announces session-expired on 401 for normal endpoints', async () => {
      fetchMock().mockResolvedValue(respond(401, { error: 'Silakan masuk terlebih dahulu.' }));
      const listener = jest.fn();
      window.addEventListener('session-expired', listener);
      try {
        await expect(api('/cart')).rejects.toMatchObject({ status: 401 });
        expect(listener).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener('session-expired', listener);
      }
    });

    it('does not announce it for /auth/* so a wrong password is not treated as an expired session', async () => {
      fetchMock().mockResolvedValue(respond(401, { error: 'Email atau password salah.' }));
      const listener = jest.fn();
      window.addEventListener('session-expired', listener);
      try {
        await expect(api('/auth/login', 'POST', {})).rejects.toThrow('Email atau password salah.');
        expect(listener).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('session-expired', listener);
      }
    });

    it('does not announce it for other error statuses', async () => {
      fetchMock().mockResolvedValue(respond(403, { error: 'Akses ini hanya untuk admin.' }));
      const listener = jest.fn();
      window.addEventListener('session-expired', listener);
      try {
        await expect(api('/admin/orders')).rejects.toMatchObject({ status: 403 });
        expect(listener).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('session-expired', listener);
      }
    });
  });
});

describe('uploadImage', () => {
  const file = (size: number, type: string) => new File([new Uint8Array(size)], 'foto', { type });

  it('rejects unsupported file types before calling the server', async () => {
    const { calls } = mockApi({});
    for (const type of ['image/gif', 'application/pdf', 'text/plain', '']) {
      await expect(uploadImage(file(10, type), 'avatar')).rejects.toThrow('Pilih gambar berformat PNG, JPEG, atau WebP.');
    }
    expect(calls).toHaveLength(0);
  });

  it('rejects files over 2 MB but accepts exactly 2 MB', async () => {
    const { calls } = mockApi({ 'POST /uploads': { status: 201, body: { url: '/uploads/x.png' } } });
    await expect(uploadImage(file(2 * 1024 * 1024 + 1, 'image/png'), 'menu')).rejects.toThrow('Ukuran gambar maksimal 2 MB.');
    expect(calls).toHaveLength(0);
    await expect(uploadImage(file(2 * 1024 * 1024, 'image/png'), 'menu')).resolves.toEqual({ url: '/uploads/x.png' });
  });

  it.each(['image/png', 'image/jpeg', 'image/webp'])('uploads %s as a base64 data URL with its kind', async type => {
    const { calls } = mockApi({ 'POST /uploads': { status: 201, body: { url: '/uploads/abc.img' } } });
    await expect(uploadImage(file(4, type), 'avatar')).resolves.toEqual({ url: '/uploads/abc.img' });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.kind).toBe('avatar');
    expect(calls[0].body.data_url).toMatch(new RegExp(`^data:${type};base64,`));
  });

  it('surfaces server-side upload errors', async () => {
    mockApi({ 'POST /uploads': { status: 413, body: { error: 'Gambar terlalu besar.' } } });
    await expect(uploadImage(file(4, 'image/png'), 'avatar')).rejects.toThrow('Gambar terlalu besar.');
  });
});
