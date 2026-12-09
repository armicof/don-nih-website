import '@testing-library/jest-dom';

// jsdom does not implement <dialog>.showModal()/close(), which the Modal component uses.
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
}
if (typeof HTMLDialogElement.prototype.close !== 'function') {
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

beforeEach(() => {
  // Any test that touches the network must install its own mock (see tests/helpers.tsx).
  globalThis.fetch = jest.fn(() => Promise.reject(new Error('fetch is not mocked in this test')));
  window.scrollTo = jest.fn();
  window.location.hash = '';
  sessionStorage.clear();
});
