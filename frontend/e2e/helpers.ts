export function go(path: string) {
  return cy.visit(`/#${path}`);
}

export function readApi<T = unknown>(path: string): Cypress.Chainable<T> {
  return cy.request<T>('GET', `/api${path}`).then((response) => {
    expect(
      response.isOkStatusCode,
      `${path}: ${response.status} ${JSON.stringify(response.body)}`
    ).to.be.true;
    return response.body;
  }) as unknown as Cypress.Chainable<T>;
}

// Observe real network responses; no cy.intercept stubs or API fixtures.
export function mutation<T = unknown>(
  path: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  action: () => void,
  status = 200
): Cypress.Chainable<T> {
  const expectedPath = `/api${path}`;
  let matchedBody: T | undefined;
  let matchedStatus = 0;
  let matchedRaw = '';
  let reqHeaders: Record<string, string> = {};
  let sawResponse = false;

  cy.window({ log: false }).then((win) => {
    const origFetch = win.fetch.bind(win);
    win.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
      const resolvedUrl = new URL(rawUrl, win.location.origin);
      const reqMethod = (
        init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')
      ).toUpperCase();
      const res = await origFetch(input, init);
      if (resolvedUrl.pathname === expectedPath && reqMethod === method) {
        matchedStatus = res.status;
        const clone = res.clone();
        matchedRaw = await clone.text();
        try {
          matchedBody = JSON.parse(matchedRaw) as T;
        } catch {
          matchedBody = matchedRaw as unknown as T;
        }
        const h = new Headers(
          init?.headers || (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined)
        );
        reqHeaders = Object.fromEntries(h.entries());
        sawResponse = true;
      }
      return res;
    };
  });

  action();

  return cy
    .wrap(null, { log: false })
    .should(() => {
      expect(sawResponse, `Expected fetch response for ${method} ${expectedPath}`).to.be.true;
    })
    .then(() => {
      expect(matchedStatus, `${method} ${path}: ${matchedRaw}`).to.equal(status);
      expect(reqHeaders['x-requested-with']).to.equal('donnih-web');
      expect(reqHeaders['content-type'] || '').to.include('application/json');
      expect(reqHeaders['authorization']).to.be.undefined;
      return matchedBody as T;
    }) as unknown as Cypress.Chainable<T>;
}

export function login(email: string, password: string, admin = false) {
  go('/login');
  cy.url().should('match', /#\/login$/);
  cy.get('input[name="email"]:visible').should('have.length', 1).clear().type(email);
  cy.get('input[name="password"]:visible').should('have.length', 1).clear().type(password, { log: false });
  mutation('/auth/login', 'POST', () => {
    cy.contains('button:visible', /^Masuk$/).click();
  });
  cy.url().should('match', admin ? /#\/admin\/orders$/ : /#\/menu$/);
}

export function logout() {
  go('/profile');
  cy.contains('button', /keluar/i).click();
  mutation('/auth/logout', 'POST', () => {
    cy.get('dialog').contains('button', /keluar/i).click();
  });
  cy.url().should('match', /#\/menu$/);
}

export function noOverflow() {
  cy.get('.loading, .skeleton').should('have.length', 0);
  cy.window().then((win) => {
    const dimensions = {
      viewport: win.innerWidth,
      document: win.document.documentElement.scrollWidth,
      body: win.document.body.scrollWidth,
    };
    expect(dimensions.document, `Document overflow: ${JSON.stringify(dimensions)}`).to.be.at.most(dimensions.viewport);
    expect(dimensions.body, `Body overflow: ${JSON.stringify(dimensions)}`).to.be.at.most(dimensions.viewport);
  });
  cy.get('body').then(($body) => {
    const openDialogs = $body.find('dialog[open]');
    openDialogs.each((_, el) => {
      expect(el.scrollWidth, 'Dialog horizontal overflow').to.be.at.most(el.clientWidth + 1);
    });
  });
}

export function loadedImage(altOrMenuName: string) {
  const slug = altOrMenuName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  cy.get(`img[alt="${altOrMenuName}"], img[src*="${slug}"]`, { timeout: 10000 })
    .first()
    .should('be.visible')
    .and(($img) => {
      const img = $img[0] as HTMLImageElement;
      expect(img.complete, `Image "${altOrMenuName}" should finish loading`).to.be.true;
      expect(img.naturalWidth, `Image "${altOrMenuName}" naturalWidth`).to.be.greaterThan(0);
    });
}

export function observeBrowser(failures: string[]) {
  Cypress.on('uncaught:exception', (err) => {
    failures.push(err.message);
    return false;
  });
  cy.on('window:before:load', (win) => {
    const origError = win.console.error.bind(win.console);
    win.console.error = (...args: unknown[]) => {
      const text = args.map(String).join(' ');
      if (/Content Security Policy|Refused to|pattern attribute value/i.test(text)) {
        failures.push(text);
      }
      origError(...args);
    };
    const origFetch = win.fetch.bind(win);
    win.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
      const resolvedUrl = new URL(rawUrl, win.location.origin);
      const method = (
        init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')
      ).toUpperCase();
      const res = await origFetch(input, init);
      const isExpectedAuth401 =
        method === 'POST' && resolvedUrl.pathname === '/api/auth/login' && res.status === 401;
      if (resolvedUrl.pathname.startsWith('/api/') && res.status >= 400 && !isExpectedAuth401) {
        failures.push(`${method} ${resolvedUrl.toString()} returned ${res.status}`);
      }
      return res;
    };
  });
}