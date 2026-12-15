import type { Cart, CartItem, Menu, Order, Topping, User } from '../src/types';

export const user: User = {
  id: 'u1',
  email: 'andi@example.com',
  fullname: 'Andi Budi',
  username: 'andi',
  phone_number: '',
  avatar_url: null,
  role: 'user',
};

export const admin: User = {
  ...user,
  id: 'a1',
  email: 'admin@example.com',
  fullname: 'Admin Donnih',
  username: 'admin',
  role: 'admin',
};

export const toppings: Topping[] = [
  { id: 9, name: 'Large', price: 5000, kind: 'size', active: true },
  { id: 11, name: 'Regular', price: 0, kind: 'size', active: true },
  { id: 10, name: 'Cold', price: 0, kind: 'temperature', active: true },
  { id: 12, name: 'Hot', price: 0, kind: 'temperature', active: true },
  { id: 20, name: 'Espresso Shot', price: 8000, kind: 'extra', active: true },
  { id: 21, name: 'Caramel Drizzle', price: 5000, kind: 'extra', active: false },
];

export const menus: Menu[] = [
  {
    id: 1,
    name: 'Americano',
    description: 'Espresso dan air panas',
    price: 20000,
    category: 'COFFEE',
    img: '/images/americano.png',
    active: true,
  },
  {
    id: 2,
    name: 'Caffe Latte',
    description: 'Espresso dan susu',
    price: 25000,
    category: 'COFFEE',
    img: '/images/caffelatte.png',
    active: true,
  },
  {
    id: 3,
    name: 'Pancake',
    description: 'Pancake dengan madu',
    price: 30000,
    category: 'BREAKFAST',
    img: '/images/pancake.png',
    active: true,
  },
  {
    id: 4,
    name: 'Menu Lawas',
    description: 'Sudah diarsipkan',
    price: 10000,
    category: 'MEAL',
    img: '',
    active: false,
  },
];

export function cartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    id: 1,
    menu_id: 1,
    name: 'Americano',
    img: '/images/americano.png',
    quantity: 2,
    unit_price: 33000,
    total: 66000,
    toppings: [toppings[0], toppings[2], toppings[4]],
    available: true,
    ...overrides,
    note: overrides.note ?? '',
  };
}

export function cartOf(...items: CartItem[]): Cart {
  return { items, total: items.reduce((sum, item) => sum + item.total, 0) };
}

export function order(overrides: Partial<Order> = {}): Order {
  return {
    id: 7,
    user_id: 'u1',
    customer_name: 'Andi Budi',
    order_status: 'WAITING',
    payment_status: 'PENDING',
    payment_method: 'CASH',
    net_income: 66000,
    created_at: '2026-12-09T12:00:00Z',
    updated_at: '2026-12-09T12:00:00Z',
    items: [
      {
        id: 1,
        name: 'Americano',
        img: '/images/americano.png',
        quantity: 2,
        price: 33000,
        toppings: [{ id: 9, name: 'Large', price: 5000 }],
        total: 66000,
        note: '',
      },
    ],
    events: [{ status: 'WAITING', created_at: '2026-12-09T12:00:00Z' }],
    ...overrides,
  };
}