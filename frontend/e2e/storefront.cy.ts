import type { Cart, Menu, Order, Topping, User } from '../src/types';
import { go, loadedImage, login, logout, mutation, noOverflow, observeBrowser, readApi } from './helpers';

const paymentText = 'Pembayaran belum diverifikasi; bayar di kasir';

function makeTag() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function makeHex(bytesLength: number) {
  let out = '';
  while (out.length < bytesLength * 2) {
    out += Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  }
  return out.slice(0, bytesLength * 2);
}

function selectMenuButton(menuName: string) {
  const plain = menuName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return cy
    .get('.product-card')
    .filter((_, card) => {
      const text = (card.textContent || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return text.includes(plain);
    })
    .first()
    .find('button.add-button');
}

function getVisibleInput(selector: string) {
  return cy.get(`${selector}:visible`).should('have.length', 1);
}

describe('Don.Nih! Storefront E2E (Cypress)', () => {
  it('guest browsing, require login guards, auth validation, and accessible dialogs', () => {
    const failures: string[] = [];
    observeBrowser(failures);

    readApi<{ demo_data: boolean; storage: string; online_payment: boolean }>('/health').then((health) => {
      expect(health).to.include({ demo_data: true, online_payment: false });
      expect(health.storage).to.be.a('string').and.not.be.empty;
    });

    go('/menu');
    cy.contains('h1, h2, h3', /^Menu pilihan$/).should('be.visible');
    loadedImage('Caffè Latte');
    noOverflow();

    cy.contains('button', /^Non-coffee$/i).click();
    cy.contains('button, a, [role="button"]', /Apple Tea/i).should('be.visible');
    cy.get('.product-card').filter((_, card) => /latte/i.test(card.textContent || '')).should('have.length', 0);
    cy.contains('button', /^Semua menu$/i).click();

    cy.get('input[aria-label="Cari menu"]:visible, input[placeholder*="Cari"]:visible').first().as('search');
    cy.get('@search').should('have.attr', 'maxlength', '100');
    cy.get('@search').clear().type('no-matching-menu-e2e');
    cy.contains('h1, h2, h3', /^Menu tidak ditemukan$/).should('be.visible');
    cy.contains('button', /^Lihat semua menu$/).click();

    selectMenuButton('Caffè Latte').as('openDetail').click();
    cy.get('fieldset input[type="radio"]').first().should('be.checked');
    cy.get('label.option')
      .filter((_, lbl) => /cold|ice|dingin|hot/i.test(lbl.textContent || ''))
      .first()
      .find('input[type="radio"]')
      .check({ force: true })
      .should('be.checked');
    cy.contains('button', /^Masuk untuk memesan$/).should('be.enabled').click();
    cy.url().should('match', /#\/login$/);
    noOverflow();

    // RequireLogin state on protected routes (/cart, /orders, /profile)
    for (const protectedPath of ['/cart', '/orders', '/profile']) {
      go(protectedPath);
      cy.contains('h1, h2, h3', /^Satu langkah menuju favoritmu$/).should('be.visible');
      noOverflow();
    }

    // Clicking login CTA on RequireLogin saves donnih-return and goes to #/login
    go('/orders');
    cy.contains('a, button', /masuk/i).first().click();
    cy.url().should('match', /#\/login$/);
    cy.window().then((win) => {
      expect(win.sessionStorage.getItem('donnih-return')).to.equal('/orders');
    });

    // Auth negative check: invalid login stays on #/login
    getVisibleInput('input[name="email"]').clear().type('nonexistent-guest@example.test');
    getVisibleInput('input[name="password"]').clear().type('WrongPassword123!', { log: false });
    cy.get('button[aria-label="Tampilkan password"]:visible').click();
    getVisibleInput('input[name="password"]').should('have.attr', 'type', 'text');
    cy.get('button[aria-label="Sembunyikan password"]:visible').click();
    getVisibleInput('input[name="password"]').should('have.attr', 'type', 'password');
    mutation('/auth/login', 'POST', () => {
      cy.contains('button:visible', /^Masuk$/).click();
    }, 401);
    cy.url().should('match', /#\/login$/);
    noOverflow();

    // Register form attributes & pattern validation
    go('/register');
    getVisibleInput('input[name="username"]')
      .should('have.attr', 'minlength', '3')
      .and('have.attr', 'maxlength', '30')
      .clear()
      .type('nama.uji-pelanggan_1')
      .then(($input) => {
        expect(($input[0] as HTMLInputElement).validity.patternMismatch).to.be.false;
      })
      .clear()
      .type('nama tidak valid')
      .then(($input) => {
        expect(($input[0] as HTMLInputElement).validity.patternMismatch).to.be.true;
      });

    getVisibleInput('input[name="fullname"]')
      .should('have.attr', 'minlength', '2')
      .and('have.attr', 'maxlength', '100');

    getVisibleInput('input[name="phone_number"]')
      .should('have.attr', 'maxlength', '25')
      .and('not.have.attr', 'required');

    getVisibleInput('input[name="email"]')
      .should('have.attr', 'maxlength', '254')
      .and('have.attr', 'required');

    getVisibleInput('input[name="password"]')
      .should('have.attr', 'minlength', '8')
      .and('have.attr', 'maxlength', '128');

    noOverflow();
    cy.then(() => {
      expect(failures).to.deep.equal([]);
    });
  });

  it('real customer purchase, return-route redirect after login, admin check, and persisted profile', () => {
    const tag = makeTag();
    const customer = {
      email: `customer-${tag}@example.test`,
      password: makeHex(64),
      fullname: `Pelanggan ${tag}`,
      username: `uji.${tag}-pelanggan`.padEnd(30, 'x'),
      phone_number: `+${'1'.repeat(24)}`,
    };
    const failures: string[] = [];
    observeBrowser(failures);

    let order!: Order;
    let originalToppings!: Topping[];
    let unitPrice = 0;
    let latte!: Menu;

    // 1. Register via UI, verify session cookie, logout, and verify donnih-return redirect on login
    go('/register');
    getVisibleInput('input[name="fullname"]').clear().type(customer.fullname);
    getVisibleInput('input[name="username"]').clear().type(customer.username);
    getVisibleInput('input[name="phone_number"]').clear().type(customer.phone_number);
    getVisibleInput('input[name="email"]').clear().type(customer.email);
    getVisibleInput('input[name="password"]').clear().type(customer.password, { log: false });

    mutation<{ user: User }>('/auth/register', 'POST', () => {
      cy.contains('button:visible', /^Buat akun$/).click();
    }, 201).then((result) => {
      expect(result.user).to.include({
        username: customer.username,
        role: 'user',
        phone_number: customer.phone_number,
      });
    });

    cy.url().should('match', /#\/menu$/);
    cy.getCookie('donnih_session').should('exist').and('have.property', 'httpOnly', true);

    logout();

    // Trigger RequireLogin from /profile and login -> should redirect back to /profile
    go('/profile');
    cy.contains('a:visible, button:visible', /masuk/i).first().click();
    cy.url().should('match', /#\/login$/);
    getVisibleInput('input[name="email"]').clear().type(customer.email);
    getVisibleInput('input[name="password"]').clear().type(customer.password, { log: false });

    mutation('/auth/login', 'POST', () => {
      cy.contains('button:visible', /^Masuk$/).click();
    }, 200);

    cy.url().should('match', /#\/profile$/);
    cy.contains('h1, h2, h3', /^Profil saya$/).should('be.visible');

    // 2. Favorites, customizations, and cart persistence across reload
    go('/menu');
    cy.contains('h1, h2, h3', /^Menu pilihan$/).should('be.visible');

    readApi<Menu[]>('/menus').then((menus) => {
      latte = menus.find((menu) => /latte/i.test(menu.name))!;
      expect(latte).to.exist;

      mutation(`/favorites/${latte.id}`, 'PUT', () => {
        cy.get('button[aria-label*="Simpan"][aria-label*="favorit"]')
          .filter((_, el) => /latte/i.test(el.getAttribute('aria-label') || ''))
          .first()
          .should('be.visible')
          .and('be.enabled')
          .click();
      });
    });

    cy.reload();
    go('/favorites');
    cy.get('button[aria-label*="Hapus"][aria-label*="favorit"]')
      .filter((_, el) => /latte/i.test(el.getAttribute('aria-label') || ''))
      .first()
      .should('be.visible');

    cy.then(() => {
      mutation(`/favorites/${latte.id}`, 'DELETE', () => {
        cy.get('button[aria-label*="Hapus"][aria-label*="favorit"]')
          .filter((_, el) => /latte/i.test(el.getAttribute('aria-label') || ''))
          .first()
          .click();
      });
    });
    cy.contains('h1, h2, h3', /^Belum ada menu favorit$/).should('be.visible');

    go('/menu');
    cy.then(() => {
      mutation(`/favorites/${latte.id}`, 'PUT', () => {
        cy.get('button[aria-label*="Simpan"][aria-label*="favorit"]')
          .filter((_, el) => /latte/i.test(el.getAttribute('aria-label') || ''))
          .first()
          .click();
      });
    });

    readApi<Topping[]>('/toppings').then((toppings) => {
      originalToppings = toppings;
      const extra =
        originalToppings.find((topping) => /extra\s*espresso|espresso/i.test(topping.name)) ??
        originalToppings.find((topping) => topping.kind === 'extra');

      selectMenuButton(latte.name).click();
      cy.contains('label', /^Large/i).find('input[type="radio"]').check({ force: true });
      cy.contains('label', /^Hot/i).find('input[type="radio"]').check({ force: true });
      if (extra) {
        cy.contains('label', new RegExp(extra.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
          .find('input[type="checkbox"]')
          .check({ force: true });
      }
      cy.get('#item-note-input').clear().type('Less ice, gula terpisah');
      noOverflow();

      mutation<Cart>('/cart', 'POST', () => {
        cy.contains('button:visible', /^Tambah ke keranjang$/).click();
      }, 201).then((cart) => {
        expect(cart.items).to.have.length.greaterThan(0);
        expect(cart.items[0].note).to.equal('Less ice, gula terpisah');
        unitPrice = cart.items[0].unit_price;
        expect(unitPrice).to.be.greaterThan(latte.price);
        if (extra) {
          expect(cart.items[0].toppings.map((topping) => topping.id)).to.include(extra.id);
        }
      });

      selectMenuButton('Pancake').click();
      mutation<Cart>('/cart', 'POST', () => {
        cy.contains('button:visible', /^Tambah ke keranjang$/).click();
      }, 201).then((twoItems) => {
        expect(twoItems.items).to.have.length(2);
        go('/cart');

        const pancake = twoItems.items.find((item) => /pancake/i.test(item.name));
        expect(pancake, 'Expected pancake item in cart').to.exist;
        mutation(`/cart/${pancake!.id}`, 'DELETE', () => {
          cy.get(`button[aria-label="Hapus ${pancake!.name}"]:visible`).click();
        });
        cy.contains('h1, h2, h3', new RegExp(pancake!.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')).should('not.exist');

        const latteItem = twoItems.items.find((i) => /latte/i.test(i.name));
        expect(latteItem, 'Expected latte item in cart').to.exist;
        mutation<Cart>(`/cart/${latteItem!.id}`, 'PATCH', () => {
          cy.get(`button[aria-label="Tambah jumlah ${latteItem!.name}"]:visible`).click();
        }).then((changed) => {
          expect(changed.total).to.equal(unitPrice * 2);
        });
      });
    });

    cy.reload();
    cy.get('[aria-label^="Jumlah "]')
      .filter((_, el) => /latte/i.test(el.getAttribute('aria-label') || ''))
      .first()
      .should('have.text', '2');
    cy.get('.cart-item-content').should('contain.text', 'Large').and('contain.text', 'Hot');
    noOverflow();

    // 3. Checkout order
    cy.contains(paymentText).should('be.visible');
    cy.contains('button:visible', /Lanjut checkout/i).click();
    noOverflow();

    mutation<Order>('/orders', 'POST', () => {
      cy.contains('button:visible', /^Buat pesanan$/).click();
    }, 201).then((createdOrder) => {
      order = createdOrder;

      // Validate fields actually returned by the backend
      expect(order).to.include({
        order_status: 'WAITING',
        net_income: unitPrice * 2,
      });

      expect(order.id).to.be.a('number');
      expect(order.user_id).to.be.a('string').and.not.be.empty;
      expect(order.customer_name).to.equal(customer.fullname);
      expect(order.created_at).to.be.a('string');
      expect(order.updated_at).to.be.a('string');

      expect(order.items).to.have.length(1);
      expect(order.items[0]).to.include({
        name: latte.name,
        quantity: 2,
        price: unitPrice,
      });

      expect(order.events.map((event) => event.status))
        .to.deep.equal(['WAITING']);

      cy.url().should('match', new RegExp(`#/orders/${order.id}$`));
    });

    cy.get('.timeline li.reached').should('have.length', 1);
    cy.get('.timeline li.reached p')
      .first()
      .invoke('text')
      .then((timestamp) => {
        cy.reload();
        cy.get('.timeline li.reached p').first().should('have.text', timestamp);
      });

    cy.then(() => {
      readApi<Order>(`/orders/${order.id}`).then((fetched) => {
        expect(fetched.events).to.deep.equal(order.events);
      });
      readApi<Cart>('/cart').then((cart) => {
        expect(cart.items).to.have.length(0);
      });
    });

    // 4. Admin login check
    const readCypressEnv = (key: string): string => {
      const cfgEnv = Cypress.config('env') as Record<string, unknown> | undefined;
      const fromConfig = cfgEnv?.[key];
      if (fromConfig !== undefined && fromConfig !== null && String(fromConfig) !== '') {
        return String(fromConfig);
      }

      try {
        const envFn = (Cypress as unknown as { env?: (name: string) => unknown }).env;
        if (typeof envFn === 'function') {
          const val = envFn(key);
          if (val !== undefined && val !== null) {
            return String(val);
          }
        }
      } catch {
        // Fallback if Cypress.env throws in this runner build
      }

      return '';
    };

    const adminEmail = readCypressEnv('E2E_ADMIN_EMAIL');
    const adminPassword = readCypressEnv('E2E_ADMIN_PASSWORD');
    if (adminEmail && adminPassword) {
      logout();
      login(adminEmail, adminPassword, true);

      go('/admin/orders');
      cy.then(() => {
        getVisibleInput('input[aria-label="Cari nomor pesanan atau pelanggan"]')
          .clear()
          .type(String(order.id));
        cy.contains('h1, h2, h3', new RegExp(`^Pesanan #${order.id}$`)).should('be.visible');
      });

      logout();
      login(customer.email, customer.password);
    }

    // 5. Profile persistence & re-login
    go('/profile');
    const updatedName = `Nama baru ${tag}`;
    getVisibleInput('input[name="fullname"]').clear().type(updatedName);
    getVisibleInput('input[name="phone_number"]').clear().type('081234567890');
    mutation('/profile', 'PATCH', () => {
      cy.contains('button:visible', /^Simpan perubahan$/).click();
    });

    cy.reload();
    getVisibleInput('input[name="fullname"]').should('have.value', updatedName);
    getVisibleInput('input[name="phone_number"]').should('have.value', '081234567890');
    noOverflow();

    logout();
    login(customer.email, customer.password);

    go('/orders');
    cy.then(() => {
      cy.contains('h1, h2, h3', new RegExp(`^Pesanan #${order.id}$`)).should('be.visible');
    });
    go('/favorites');
    cy.then(() => {
      selectMenuButton(latte.name).should('be.visible');
    });
    go('/cart');
    cy.contains('h1, h2, h3', /^Keranjang masih kosong$/).should('be.visible');

    noOverflow();
    cy.then(() => {
      expect(failures).to.deep.equal([]);
    });
  });
});