import { categories, categoryLabels, nextStatus, statusLabels, statuses } from '../src/types';

describe('order status pipeline', () => {
  it('matches the backend order: WAITING → CONFIRMED → PROCESSED → COMPLETED', () => {
    expect([...statuses]).toEqual(['WAITING', 'CONFIRMED', 'PROCESSED', 'COMPLETED', 'CANCELLED']);
  });

  it('moves exactly one step forward and stops at COMPLETED', () => {
    expect(nextStatus.WAITING).toBe('CONFIRMED');
    expect(nextStatus.CONFIRMED).toBe('PROCESSED');
    expect(nextStatus.PROCESSED).toBe('COMPLETED');
    expect(nextStatus.COMPLETED).toBeUndefined();
  });

  it('never skips or goes backwards', () => {
    for (const [from, to] of Object.entries(nextStatus)) {
      expect(statuses.indexOf(to as typeof statuses[number])).toBe(statuses.indexOf(from as typeof statuses[number]) + 1);
    }
  });

  it('has a label for every status', () => {
    for (const status of statuses) expect(statusLabels[status]).toBeTruthy();
  });
});

describe('menu categories', () => {
  it('matches the categories accepted by the backend', () => {
    expect(new Set(categories)).toEqual(new Set(['COFFEE', 'NON-COFFEE', 'DESSERT', 'BREAKFAST', 'MEAL']));
  });

  it('has a label for every category and no extras', () => {
    expect(Object.keys(categoryLabels).sort()).toEqual([...categories].sort());
    for (const category of categories) expect(categoryLabels[category]).toBeTruthy();
  });
});
