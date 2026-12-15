"""Unit tests for the backend that need no MongoDB and no running server.

Run from the project root: python -m unittest tests.test_unit_backend -v

Pure helpers are tested directly. Code that normally talks to MongoDB runs against a
tiny in-memory fake database, and the Flask layer runs through Flask's test client with
the Application mocked out. The slower, end to end checks stay in tests/test_api.py.
"""

from __future__ import annotations

import os
import re
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import UTC, datetime
from io import StringIO
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

from pymongo import ASCENDING, DESCENDING
from pymongo.errors import PyMongoError

from backend import cli as cli_module
from backend import db as dbmod
from backend.app import (
    CATEGORIES,
    PUBLIC_USER_FIELDS,
    STATUSES,
    ApiError,
    Application,
    Response,
    _project_user,
    integer,
    phone,
    public_record,
    text,
)
from backend.server import CONTENT_SECURITY_POLICY, MAX_BODY, create_app


# --------------------------------------------------------------------------- fakes
def _matches(doc: dict[str, Any], query: dict[str, Any]) -> bool:
    for key, condition in query.items():
        if isinstance(condition, dict) and '$in' in condition:
            if doc.get(key) not in condition['$in']:
                return False
        elif doc.get(key) != condition:
            return False
    return True


class FakeCursor(list):
    def sort(self, key: str, direction: int = ASCENDING):  # type: ignore[override]
        return FakeCursor(sorted(self, key=lambda d: d[key], reverse=direction == DESCENDING))


class FakeCollection:
    def __init__(self, docs: list[dict[str, Any]] | None = None):
        self.docs = [dict(d) for d in docs or []]

    def find_one(self, query: dict[str, Any] | None = None, projection: Any = None):
        for doc in self.docs:
            if _matches(doc, query or {}):
                return dict(doc)
        return None

    def find(self, query: dict[str, Any] | None = None):
        return FakeCursor(dict(d) for d in self.docs if _matches(d, query or {}))


class FakeDb:
    def __init__(self, **collections: list[dict[str, Any]]):
        self.collections = {name: FakeCollection(docs) for name, docs in collections.items()}

    def __getitem__(self, name: str) -> FakeCollection:
        return self.collections.setdefault(name, FakeCollection())


TOPPINGS = [
    {'_id': 'a', 'id': 9, 'name': 'Large', 'price': 5000, 'kind': 'size', 'active': 1},
    {'_id': 'b', 'id': 11, 'name': 'Regular', 'price': 0, 'kind': 'size', 'active': 1},
    {'_id': 'c', 'id': 10, 'name': 'Cold', 'price': 0, 'kind': 'temperature', 'active': 1},
    {'_id': 'd', 'id': 12, 'name': 'Hot', 'price': 0, 'kind': 'temperature', 'active': 1},
    {'_id': 'e', 'id': 20, 'name': 'Espresso Shot', 'price': 8000, 'kind': 'extra', 'active': 1},
    {'_id': 'f', 'id': 21, 'name': 'Caramel Drizzle', 'price': 5000, 'kind': 'extra', 'active': 0},
]
MENUS = [
    {'_id': 'm1', 'id': 1, 'name': 'Americano', 'price': 20000, 'img': '/images/americano.png', 'active': 1},
    {'_id': 'm2', 'id': 2, 'name': 'Pancake', 'price': 30000, 'img': '/images/pancake.png', 'active': 1},
    {'_id': 'm3', 'id': 3, 'name': 'Retired', 'price': 10000, 'img': '', 'active': 0},
]


# ----------------------------------------------------------------- input validators
class TextValidatorTests(unittest.TestCase):
    def test_returns_stripped_value(self):
        self.assertEqual(text('  Kopi Susu  ', 'Nama'), 'Kopi Susu')

    def test_length_bounds_are_inclusive_and_measured_after_strip(self):
        self.assertEqual(text('ab', 'Nama', 2, 4), 'ab')
        self.assertEqual(text(' abcd ', 'Nama', 2, 4), 'abcd')
        for bad in ('a', 'abcde', '   ', ''):
            with self.subTest(value=bad), self.assertRaises(ApiError):
                text(bad, 'Nama', 2, 4)

    def test_minimum_zero_allows_empty_string(self):
        self.assertEqual(text('   ', 'Catatan', 0, 10), '')

    def test_non_string_values_are_rejected(self):
        for bad in (None, 123, 1.5, True, [], {}, b'bytes'):
            with self.subTest(value=bad), self.assertRaises(ApiError):
                text(bad, 'Nama')

    def test_error_is_400_and_mentions_label_and_range(self):
        with self.assertRaises(ApiError) as caught:
            text('x', 'Nama menu', 3, 9)
        self.assertEqual(caught.exception.status, 400)
        self.assertIn('Nama menu', str(caught.exception))
        self.assertIn('3–9', str(caught.exception))


class IntegerValidatorTests(unittest.TestCase):
    def test_accepts_values_on_both_bounds(self):
        self.assertEqual(integer(1, 'Jumlah', 1, 99), 1)
        self.assertEqual(integer(99, 'Jumlah', 1, 99), 99)

    def test_rejects_out_of_range(self):
        for bad in (0, 100, -5):
            with self.subTest(value=bad), self.assertRaises(ApiError):
                integer(bad, 'Jumlah', 1, 99)

    def test_rejects_non_int_types_including_bool_and_numeric_strings(self):
        for bad in (True, False, 1.0, '5', None, [5]):
            with self.subTest(value=bad), self.assertRaises(ApiError):
                integer(bad, 'Jumlah', 0, 99)

    def test_defaults_allow_zero_up_to_one_hundred_million(self):
        self.assertEqual(integer(0, 'Harga'), 0)
        self.assertEqual(integer(100_000_000, 'Harga'), 100_000_000)
        with self.assertRaises(ApiError):
            integer(100_000_001, 'Harga')

    def test_error_is_400_and_mentions_label(self):
        with self.assertRaises(ApiError) as caught:
            integer(500, 'Jumlah', 1, 99)
        self.assertEqual(caught.exception.status, 400)
        self.assertIn('Jumlah', str(caught.exception))


class PhoneValidatorTests(unittest.TestCase):
    def test_accepts_common_formats(self):
        for ok in ('+62 812-3456-7890', '(021) 555-1234', '081234567890', '123456'):
            with self.subTest(value=ok):
                self.assertEqual(phone(ok), ok)

    def test_empty_phone_is_allowed_and_stripped(self):
        self.assertEqual(phone(''), '')
        self.assertEqual(phone('   '), '')
        self.assertEqual(phone('  081234567  '), '081234567')

    def test_rejects_letters_symbols_and_too_short_or_too_long(self):
        for bad in ('abc12345', '0812-ext-1', '12345', '1' * 26, '081#234567'):
            with self.subTest(value=bad), self.assertRaises(ApiError) as caught:
                phone(bad)
            self.assertEqual(caught.exception.status, 400)

    def test_rejects_non_string(self):
        for bad in (None, 81234567, ['0812']):
            with self.subTest(value=bad), self.assertRaises(ApiError):
                phone(bad)


# --------------------------------------------------------------- record shaping
class RecordShapingTests(unittest.TestCase):
    def test_public_record_empty_inputs_become_empty_dict(self):
        self.assertEqual(public_record(None), {})
        self.assertEqual(public_record({}), {})

    def test_public_record_drops_mongo_id_and_coerces_active_to_bool(self):
        row = {'_id': 'x', 'id': 1, 'name': 'Kopi', 'active': 1}
        result = public_record(row)
        self.assertEqual(result, {'id': 1, 'name': 'Kopi', 'active': True})
        self.assertIs(result['active'], True)
        self.assertIs(public_record({'active': 0})['active'], False)

    def test_public_record_does_not_add_active_or_mutate_input(self):
        row = {'_id': 'x', 'id': 1}
        self.assertEqual(public_record(row), {'id': 1})
        self.assertIn('_id', row)

    def test_project_user_none(self):
        self.assertIsNone(_project_user(None))
        self.assertIsNone(_project_user({}))

    def test_project_user_exposes_only_public_fields_and_applies_defaults(self):
        doc = {
            'id': 'u1',
            'email': 'a@b.co',
            'username': 'andi',
            'fullname': 'Andi',
            'avatar_url': None,
            'password_hash': 'secret',
            'salt': 'secret',
        }
        result = _project_user(doc)
        assert result is not None
        self.assertEqual(set(result), set(PUBLIC_USER_FIELDS))
        self.assertEqual(result['role'], 'user')
        self.assertEqual(result['phone_number'], '')
        self.assertNotIn('secret', str(result))

    def test_project_user_keeps_admin_role(self):
        result = _project_user({'id': 'u', 'role': 'admin'})
        assert result is not None
        self.assertEqual(result['role'], 'admin')


class ConstantsAndErrorsTests(unittest.TestCase):
    def test_order_status_pipeline_is_ordered(self):
        self.assertEqual(STATUSES, ['WAITING', 'CONFIRMED', 'PROCESSED', 'COMPLETED'])

    def test_menu_categories(self):
        self.assertEqual(CATEGORIES, {'COFFEE', 'NON-COFFEE', 'DESSERT', 'BREAKFAST', 'MEAL'})

    def test_api_error_carries_status_and_message(self):
        error = ApiError(418, 'teh saja')
        self.assertEqual(error.status, 418)
        self.assertEqual(str(error), 'teh saja')

    def test_response_defaults(self):
        reply = Response({'ok': True})
        self.assertEqual((reply.data, reply.status, reply.session), ({'ok': True}, 200, None))


class RequireUserTests(unittest.TestCase):
    def test_anonymous_gets_401(self):
        with self.assertRaises(ApiError) as caught:
            Application.require_user(None)
        self.assertEqual(caught.exception.status, 401)

    def test_anonymous_gets_401_even_for_admin_routes(self):
        with self.assertRaises(ApiError) as caught:
            Application.require_user(None, admin=True)
        self.assertEqual(caught.exception.status, 401)

    def test_regular_user_is_blocked_from_admin_with_403(self):
        with self.assertRaises(ApiError) as caught:
            Application.require_user({'id': 'u', 'role': 'user'}, admin=True)
        self.assertEqual(caught.exception.status, 403)

    def test_user_without_role_is_not_admin(self):
        with self.assertRaises(ApiError):
            Application.require_user({'id': 'u'}, admin=True)

    def test_admin_passes_and_regular_user_passes_normal_routes(self):
        admin = {'id': 'a', 'role': 'admin'}
        user = {'id': 'u', 'role': 'user'}
        self.assertIs(Application.require_user(admin, admin=True), admin)
        self.assertIs(Application.require_user(user), user)


class RequestBodyGuardTests(unittest.TestCase):
    def test_non_object_bodies_are_rejected_before_touching_the_database(self):
        app = Application('mongodb://unused.invalid')
        with patch('backend.app.connect') as connect:
            for bad in (None, [], [1], 'teks', 5):
                with self.subTest(body=bad), self.assertRaises(ApiError) as caught:
                    app.request('POST', '/api/cart', bad)
                self.assertEqual(caught.exception.status, 400)
            connect.assert_not_called()


# ------------------------------------------------------------ catalog / cart logic
class ActiveMenuTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDb(menus=MENUS)

    def test_returns_public_record_for_active_menu(self):
        menu = Application.active_menu(self.db, 1)
        self.assertEqual(menu['name'], 'Americano')
        self.assertNotIn('_id', menu)
        self.assertIs(menu['active'], True)

    def test_inactive_and_unknown_menu_are_404(self):
        for mid in (3, 999):
            with self.subTest(id=mid), self.assertRaises(ApiError) as caught:
                Application.active_menu(self.db, mid)
            self.assertEqual(caught.exception.status, 404)


class ValidateToppingsTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDb(toppings=TOPPINGS)

    def check_400(self, ids: object):
        with self.assertRaises(ApiError) as caught:
            Application.validate_toppings(self.db, ids)
        self.assertEqual(caught.exception.status, 400)

    def test_one_size_one_temperature_and_extras_are_valid(self):
        self.assertEqual(Application.validate_toppings(self.db, [9, 10]), [9, 10])
        self.assertEqual(Application.validate_toppings(self.db, [11, 12, 20]), [11, 12, 20])

    def test_rejects_non_list_duplicates_and_non_int_ids(self):
        for bad in (None, 'abc', {'9': 1}, (9, 10), [9, 9, 10], [9, '10'], [9, 10.0], [True, 10]):
            with self.subTest(ids=bad):
                self.check_400(bad)

    def test_rejects_more_than_fifty_ids(self):
        self.check_400(list(range(1, 52)))

    def test_rejects_unknown_or_inactive_topping(self):
        self.check_400([9, 10, 999])
        self.check_400([9, 10, 21])  # Caramel Drizzle is archived

    def test_requires_exactly_one_size_and_one_temperature(self):
        self.check_400([])
        self.check_400([10])  # no size
        self.check_400([9])  # no temperature
        self.check_400([9, 11, 10])  # two sizes
        self.check_400([9, 10, 12])  # two temperatures
        self.check_400([20, 10])  # extra instead of size


class CartTests(unittest.TestCase):
    def build(self, rows: list[dict[str, Any]], menus=MENUS, toppings=TOPPINGS) -> FakeDb:
        return FakeDb(carts=rows, menus=menus, toppings=toppings)

    def test_empty_cart(self):
        cart = Application.cart(self.build([]), 'u1')
        self.assertEqual(cart, {'items': [], 'total': 0})

    def test_prices_are_menu_plus_toppings_times_quantity(self):
        db = self.build(
            [
                {'id': 1, 'user_id': 'u1', 'menu_id': 1, 'topping_ids': [9, 10, 20], 'quantity': 2},
                {'id': 2, 'user_id': 'u1', 'menu_id': 2, 'topping_ids': [11, 12], 'quantity': 1},
            ]
        )
        cart = Application.cart(db, 'u1')
        first, second = cart['items']
        self.assertEqual((first['unit_price'], first['total']), (33000, 66000))
        self.assertEqual((second['unit_price'], second['total']), (30000, 30000))
        self.assertEqual(cart['total'], 96000)
        self.assertEqual(first['name'], 'Americano')
        self.assertEqual([t['name'] for t in first['toppings']], ['Large', 'Cold', 'Espresso Shot'])
        self.assertTrue(first['available'] and second['available'])

    def test_only_the_owners_rows_are_returned_and_sorted_by_id(self):
        db = self.build(
            [
                {'id': 3, 'user_id': 'u1', 'menu_id': 2, 'topping_ids': [11, 12], 'quantity': 1},
                {'id': 2, 'user_id': 'u2', 'menu_id': 1, 'topping_ids': [9, 10], 'quantity': 5},
                {'id': 1, 'user_id': 'u1', 'menu_id': 1, 'topping_ids': [11, 10], 'quantity': 1},
            ]
        )
        cart = Application.cart(db, 'u1')
        self.assertEqual([item['id'] for item in cart['items']], [1, 3])
        self.assertEqual(cart['total'], 20000 + 30000)

    def test_toppings_keep_the_order_they_were_added_in(self):
        db = self.build([{'id': 1, 'user_id': 'u1', 'menu_id': 1, 'topping_ids': [20, 10, 9], 'quantity': 1}])
        names = [t['name'] for t in Application.cart(db, 'u1')['items'][0]['toppings']]
        self.assertEqual(names, ['Espresso Shot', 'Cold', 'Large'])

    def test_menu_without_toppings_is_just_the_menu_price(self):
        db = self.build([{'id': 1, 'user_id': 'u1', 'menu_id': 1, 'quantity': 3}])
        item = Application.cart(db, 'u1')['items'][0]
        self.assertEqual((item['unit_price'], item['total'], item['toppings']), (20000, 60000, []))

    def test_archived_menu_marks_item_unavailable(self):
        db = self.build([{'id': 1, 'user_id': 'u1', 'menu_id': 3, 'topping_ids': [11, 12], 'quantity': 1}])
        self.assertFalse(Application.cart(db, 'u1')['items'][0]['available'])

    def test_archived_topping_marks_item_unavailable(self):
        db = self.build([{'id': 1, 'user_id': 'u1', 'menu_id': 1, 'topping_ids': [11, 12, 21], 'quantity': 1}])
        self.assertFalse(Application.cart(db, 'u1')['items'][0]['available'])

    def test_missing_menu_is_unavailable_and_free_instead_of_crashing(self):
        db = self.build([{'id': 1, 'user_id': 'u1', 'menu_id': 999, 'topping_ids': [], 'quantity': 2}])
        item = Application.cart(db, 'u1')['items'][0]
        self.assertEqual((item['name'], item['unit_price'], item['total']), ('', 0, 0))
        self.assertFalse(item['available'])


class OrderSerializationTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDb(
            orders=[
                {
                    '_id': 'o',
                    'id': 5,
                    'user_id': 'u1',
                    'order_status': 'WAITING',
                    'net_income': 96000,
                    'idempotency_key': 'k' * 16,
                    'checkout_complete': True,
                }
            ],
            order_details=[
                {
                    '_id': 'd2',
                    'id': 2,
                    'order_id': 5,
                    'name': 'Pancake',
                    'quantity': 1,
                    'price': 30000,
                    'toppings_json': '[{"id": 11, "name": "Regular", "price": 0}]',
                },
                {
                    '_id': 'd1',
                    'id': 1,
                    'order_id': 5,
                    'name': 'Americano',
                    'quantity': 2,
                    'price': 33000,
                    'toppings_json': [{'id': 9, 'name': 'Large', 'price': 5000}],
                },
                {'_id': 'd3', 'id': 3, 'order_id': 6, 'name': 'Orang lain', 'quantity': 1, 'price': 1},
            ],
            order_events=[
                {'_id': 'e2', 'id': 2, 'order_id': 5, 'status': 'CONFIRMED', 'created_at': 't2', 'x': 1},
                {'_id': 'e1', 'id': 1, 'order_id': 5, 'status': 'WAITING', 'created_at': 't1'},
                {'_id': 'e3', 'id': 3, 'order_id': 6, 'status': 'WAITING', 'created_at': 't0'},
            ],
        )

    def test_unknown_order_is_404(self):
        with self.assertRaises(ApiError) as caught:
            Application.order(self.db, 404)
        self.assertEqual(caught.exception.status, 404)

    def test_internal_fields_are_not_leaked(self):
        order = Application.order(self.db, 5)
        for hidden in ('_id', 'idempotency_key', 'checkout_complete'):
            self.assertNotIn(hidden, order)
        self.assertEqual(order['order_status'], 'WAITING')

    def test_items_are_sorted_scoped_and_have_totals_and_parsed_toppings(self):
        items = Application.order(self.db, 5)['items']
        self.assertEqual([i['name'] for i in items], ['Americano', 'Pancake'])
        self.assertEqual([i['total'] for i in items], [66000, 30000])
        self.assertEqual(items[0]['toppings'], [{'id': 9, 'name': 'Large', 'price': 5000}])
        self.assertEqual(items[1]['toppings'], [{'id': 11, 'name': 'Regular', 'price': 0}])
        for item in items:
            self.assertNotIn('toppings_json', item)
            self.assertNotIn('_id', item)

    def test_missing_toppings_json_defaults_to_empty_list(self):
        db = FakeDb(
            orders=[{'id': 1}],
            order_details=[{'id': 1, 'order_id': 1, 'quantity': 3, 'price': 10}],
        )
        self.assertEqual(Application.order(db, 1)['items'][0]['toppings'], [])

    def test_events_are_chronological_and_only_expose_status_and_time(self):
        events = Application.order(self.db, 5)['events']
        self.assertEqual(
            events,
            [{'status': 'WAITING', 'created_at': 't1'}, {'status': 'CONFIRMED', 'created_at': 't2'}],
        )


class ImagePathTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDb(
            uploads=[
                {'path': '/uploads/menu1.png', 'kind': 'menu'},
                {'path': '/uploads/avatar1.png', 'kind': 'avatar'},
            ]
        )

    def test_bundled_assets_are_accepted_and_stripped(self):
        self.assertEqual(Application.image_path(self.db, '/images/espresso.png'), '/images/espresso.png')
        self.assertEqual(Application.image_path(self.db, '  /images/pancake.png '), '/images/pancake.png')

    def test_uploaded_menu_images_are_accepted(self):
        self.assertEqual(Application.image_path(self.db, '/uploads/menu1.png'), '/uploads/menu1.png')

    def test_avatar_uploads_cannot_be_used_as_menu_images(self):
        with self.assertRaises(ApiError) as caught:
            Application.image_path(self.db, '/uploads/avatar1.png')
        self.assertEqual(caught.exception.status, 400)

    def test_unknown_paths_and_traversal_are_rejected(self):
        for bad in (
            '/images/not-bundled.png',
            '/images/../images/espresso.png',
            '/images/../../etc/passwd',
            'https://evil.example/x.png',
            'espresso.png',
            '/uploads/never-uploaded.png',
        ):
            with self.subTest(path=bad), self.assertRaises(ApiError) as caught:
                Application.image_path(self.db, bad)
            self.assertEqual(caught.exception.status, 400)

    def test_non_string_and_blank_values_are_rejected(self):
        for bad in (None, 5, '', '   ', '/images/' + 'a' * 200):
            with self.subTest(value=bad), self.assertRaises(ApiError):
                Application.image_path(self.db, bad)


# ------------------------------------------------------------------ backend/db.py
class PasswordHashTests(unittest.TestCase):
    def test_hash_has_expected_format(self):
        stored = dbmod.hash_password('rahasia-123')
        algorithm, iterations, salt, digest = stored.split('$')
        self.assertEqual((algorithm, iterations), ('pbkdf2_sha256', '260000'))
        self.assertRegex(salt, r'^[0-9a-f]{32}$')
        self.assertRegex(digest, r'^[0-9a-f]{64}$')
        self.assertNotIn('rahasia-123', stored)

    def test_same_password_gets_a_different_salt_each_time(self):
        self.assertNotEqual(dbmod.hash_password('sama'), dbmod.hash_password('sama'))

    def test_verify_accepts_correct_and_rejects_wrong_password(self):
        stored = dbmod.hash_password('Benar-Pass-42')
        self.assertTrue(dbmod.verify_password('Benar-Pass-42', stored))
        self.assertFalse(dbmod.verify_password('benar-pass-42', stored))
        self.assertFalse(dbmod.verify_password('', stored))

    def test_unicode_passwords_round_trip(self):
        stored = dbmod.hash_password('kopi☕-susu-ñ')
        self.assertTrue(dbmod.verify_password('kopi☕-susu-ñ', stored))
        self.assertFalse(dbmod.verify_password('kopi-susu-n', stored))

    def test_malformed_or_foreign_hashes_fail_closed(self):
        good = dbmod.hash_password('x')
        _, iterations, salt, digest = good.split('$')
        for bad in (
            '',
            'bukan-hash',
            f'md5${iterations}${salt}${digest}',
            f'pbkdf2_sha256$abc${salt}${digest}',
            f'pbkdf2_sha256${iterations}${salt}',
            f'pbkdf2_sha256${iterations}${salt}${"0" * 64}',
        ):
            with self.subTest(stored=bad):
                self.assertFalse(dbmod.verify_password('x', bad))


class NowTests(unittest.TestCase):
    def test_now_is_timezone_aware_utc_iso8601(self):
        before = datetime.now(UTC)
        stamp = dbmod.now()
        after = datetime.now(UTC)
        parsed = datetime.fromisoformat(stamp)
        self.assertEqual(parsed.utcoffset().total_seconds(), 0)  # type: ignore[union-attr]
        self.assertTrue(before <= parsed <= after)


class LoadEnvTests(unittest.TestCase):
    def test_parses_values_and_never_overrides_existing_environment(self):
        content = (
            '# komentar\n'
            '\n'
            'DONNIH_T_HOST=127.0.0.1\n'
            'DONNIH_T_PORT = 8000\n'
            'DONNIH_T_DOUBLE="halo dunia"\n'
            "DONNIH_T_SINGLE='x y'\n"
            'DONNIH_T_EMPTY=\n'
            'DONNIH_T_NOEQUALS\n'
            'DONNIH_T_URI=mongodb://a:b@h/db?x=1&y=2\n'
            '#DONNIH_T_COMMENTED=1\n'
        )
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'DONNIH_T_PORT': '9999'}):
            env_file = Path(tmp) / '.env'
            env_file.write_text(content, encoding='utf-8')
            dbmod.load_env(env_file)
            self.assertEqual(os.environ['DONNIH_T_HOST'], '127.0.0.1')
            self.assertEqual(os.environ['DONNIH_T_PORT'], '9999')  # pre-set value wins
            self.assertEqual(os.environ['DONNIH_T_DOUBLE'], 'halo dunia')
            self.assertEqual(os.environ['DONNIH_T_SINGLE'], 'x y')
            self.assertEqual(os.environ['DONNIH_T_EMPTY'], '')
            self.assertEqual(os.environ['DONNIH_T_URI'], 'mongodb://a:b@h/db?x=1&y=2')
            self.assertNotIn('DONNIH_T_NOEQUALS', os.environ)
            self.assertNotIn('DONNIH_T_COMMENTED', os.environ)

    def test_missing_file_is_a_no_op(self):
        with tempfile.TemporaryDirectory() as tmp:
            before = dict(os.environ)
            dbmod.load_env(Path(tmp) / 'tidak-ada.env')
            self.assertEqual(dict(os.environ), before)


class ResolveUriTests(unittest.TestCase):
    def resolve(self, argument: str = '', **env: str) -> str:
        with patch.dict(os.environ, env, clear=True):
            return dbmod._resolve_uri(argument)

    def test_explicit_mongodb_argument_wins(self):
        self.assertEqual(
            self.resolve('mongodb://arg/', MONGODB_URI='mongodb://env/'),
            'mongodb://arg/',
        )
        self.assertEqual(self.resolve('mongodb+srv://arg/'), 'mongodb+srv://arg/')

    def test_non_mongodb_argument_is_ignored_in_favour_of_env(self):
        self.assertEqual(self.resolve('/tmp/old.sqlite', MONGODB_URI='mongodb://env/'), 'mongodb://env/')

    def test_mongodb_uri_beats_database_url(self):
        env = {'MONGODB_URI': 'mongodb://one/', 'DATABASE_URL': 'mongodb://two/'}
        self.assertEqual(self.resolve(**env), 'mongodb://one/')

    def test_database_url_is_used_only_with_a_mongodb_scheme(self):
        self.assertEqual(self.resolve(DATABASE_URL='mongodb+srv://two/'), 'mongodb+srv://two/')
        with self.assertRaises(RuntimeError):
            self.resolve(DATABASE_URL='postgresql://x/y')

    def test_whitespace_is_trimmed_and_missing_config_raises(self):
        self.assertEqual(self.resolve(MONGODB_URI='  mongodb://env/  '), 'mongodb://env/')
        with self.assertRaisesRegex(RuntimeError, 'MONGODB_URI'):
            self.resolve()
        with self.assertRaises(RuntimeError):
            self.resolve(MONGODB_URI='   ')


class ConnectTests(unittest.TestCase):
    class FakeClient:
        def __getitem__(self, name: str) -> str:
            return f'db:{name}'

    def connect(self, db_name: str | None = None, **env: str) -> Any:
        with (
            patch.dict(os.environ, env, clear=True),
            patch.object(dbmod, 'get_client', return_value=self.FakeClient()),
        ):
            return dbmod.connect('mongodb://x/', db_name=db_name)

    def test_argument_beats_environment_beats_default(self):
        self.assertEqual(self.connect('dari-argumen', MONGODB_DB_NAME='dari-env'), 'db:dari-argumen')
        self.assertEqual(self.connect(MONGODB_DB_NAME='dari-env'), 'db:dari-env')
        self.assertEqual(self.connect(), f'db:{dbmod.DEFAULT_DB_NAME}')

    def test_blank_environment_value_falls_back_to_default(self):
        self.assertEqual(self.connect(MONGODB_DB_NAME='   '), f'db:{dbmod.DEFAULT_DB_NAME}')


class VoucherCliTests(unittest.TestCase):
    def test_sync_vouchers_command_calls_sync_and_reports_count(self):
        output = StringIO()
        with (
            patch('sys.argv', ['backend.cli', '--database', 'mongodb://test/', '--db-name', 'voucher_test', 'sync-vouchers']),
            patch.object(cli_module, 'initialize') as initialize,
            patch.object(cli_module, 'sync_managed_vouchers', return_value=2) as sync,
            redirect_stdout(output),
        ):
            cli_module.main()

        initialize.assert_called_once_with('mongodb://test/', db_name='voucher_test')
        sync.assert_called_once_with('mongodb://test/', db_name='voucher_test')
        self.assertIn('2 voucher dari kode sumber disinkronkan.', output.getvalue())


class VoucherSyncTests(unittest.TestCase):
    def test_sync_upserts_each_managed_voucher_and_archives_removed_codes(self):
        database = MagicMock()
        entries = [
            {'code': 'SAVE10', 'discount_type': 'percent', 'value': 10, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'LESS5K', 'discount_type': 'fixed', 'value': 5000, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
        ]
        with (
            patch.object(dbmod, 'initialize') as initialize,
            patch.object(dbmod, 'connect', return_value=database) as connect,
            patch('backend.vouchers.MANAGED_VOUCHERS', entries),
        ):
            count = dbmod.sync_managed_vouchers('mongodb://test/', db_name='voucher_test')

        self.assertEqual(count, 2)
        initialize.assert_called_once_with('mongodb://test/', db_name='voucher_test')
        connect.assert_called_once_with('mongodb://test/', db_name='voucher_test')
        self.assertEqual(database['vouchers'].update_one.call_count, 2)
        database['vouchers'].update_one.assert_any_call(
            {'code': 'SAVE10'},
            {'$set': {**entries[0], 'managed_by': 'source'}},
            upsert=True,
        )
        database['vouchers'].update_many.assert_called_once_with(
            {'managed_by': 'source', 'code': {'$nin': ['SAVE10', 'LESS5K']}},
            {'$set': {'active': False}},
        )

    def test_sync_rejects_invalid_voucher_definitions(self):
        invalid_entries = [
            {'code': '', 'discount_type': 'fixed', 'value': 1, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'lowercase', 'discount_type': 'fixed', 'value': 1, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'BAD-CODE', 'discount_type': 'fixed', 'value': 1, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'BADTYPE', 'discount_type': 'unknown', 'value': 1, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'BADVALUE', 'discount_type': 'fixed', 'value': 0, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'BADPERCENT', 'discount_type': 'percent', 'value': 101, 'active': True, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'BADACTIVE', 'discount_type': 'fixed', 'value': 1, 'active': 1, 'expires_at': '2099-01-01T00:00:00+00:00'},
            {'code': 'BADEXPIRY', 'discount_type': 'fixed', 'value': 1, 'active': True, 'expires_at': None},
        ]
        with patch.object(dbmod, 'initialize'), patch.object(dbmod, 'connect', return_value=MagicMock()):
            for voucher in invalid_entries:
                with (
                    self.subTest(code=voucher['code']),
                    patch('backend.vouchers.MANAGED_VOUCHERS', [voucher]),
                    self.assertRaises(ValueError),
                ):
                    dbmod.sync_managed_vouchers('mongodb://test/')


class VoucherDiscountTests(unittest.TestCase):
    def voucher(self, **changes: Any) -> dict[str, Any]:
        return {
            'code': 'SAVE10', 'discount_type': 'percent', 'value': 10,
            'active': True, 'expires_at': '2099-01-01T00:00:00+00:00', **changes,
        }

    def test_percentage_fixed_and_discount_caps(self):
        self.assertEqual(Application.voucher_discount(self.voucher(), 10000), 1000)
        self.assertEqual(Application.voucher_discount(self.voucher(discount_type='fixed', value=15000), 10000), 10000)
        self.assertEqual(Application.voucher_discount(self.voucher(discount_type='fixed', value=5000), 10000), 5000)

    def test_rejects_missing_inactive_expired_malformed_and_invalid_vouchers(self):
        invalid = [
            None,
            self.voucher(active=False),
            self.voucher(expires_at='2000-01-01T00:00:00+00:00'),
            self.voucher(expires_at='not-a-date'),
            self.voucher(value=0),
            self.voucher(value=True),
            self.voucher(value=101),
            self.voucher(discount_type='unknown'),
        ]
        for voucher in invalid:
            with self.subTest(voucher=voucher), self.assertRaises(ApiError):
                Application.voucher_discount(voucher, 10000)


class GetClientTests(unittest.TestCase):
    def test_clients_are_cached_per_uri(self):
        saved = dict(dbmod._CLIENTS)  # other test modules may have cached real clients
        dbmod._CLIENTS.clear()
        try:
            with patch.object(dbmod, 'MongoClient') as factory:
                factory.side_effect = lambda uri, **kwargs: object()
                first = dbmod.get_client('mongodb://one/')
                again = dbmod.get_client('mongodb://one/')
                other = dbmod.get_client('mongodb://two/')
            self.assertIs(first, again)
            self.assertIsNot(first, other)
            self.assertEqual(factory.call_count, 2)
            self.assertEqual(factory.call_args_list[0].kwargs['maxPoolSize'], 10)
        finally:
            dbmod._CLIENTS.clear()
            dbmod._CLIENTS.update(saved)


# ------------------------------------------------------------- backend/server.py
API_HEADERS = {'X-Requested-With': 'donnih-web', 'Origin': 'http://localhost:5173'}


class ServerTestCase(unittest.TestCase):
    """Builds the Flask app with Application mocked out and a throwaway frontend/dist."""

    def build_client(self, **options: Any):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        dist = self.root / 'frontend' / 'dist'
        (dist / 'assets').mkdir(parents=True)
        (dist / 'index.html').write_text('<html>spa</html>', encoding='utf-8')
        (dist / 'assets' / 'app.js').write_text('console.log(1)', encoding='utf-8')
        (dist / 'assets' / 'app.css').write_text('body{}', encoding='utf-8')
        (dist / '.hidden.txt').write_text('hidden', encoding='utf-8')
        (self.root / 'frontend' / 'secret.txt').write_text('TOPSECRET', encoding='utf-8')
        with patch('backend.server.ROOT', self.root), patch('backend.server.Application') as factory:
            flask_app = create_app('mongodb://unused.invalid', **options)
        self.api = factory.return_value
        self.api.request.return_value = Response({'ok': True})
        return flask_app.test_client()


class SecurityGuardTests(ServerTestCase):
    def post(self, client, headers: dict[str, str] | None = None, **kwargs: Any):
        merged = {**API_HEADERS, **(headers or {})}
        kwargs.setdefault('json', {'a': 1})
        return client.post('/api/orders', headers=merged, **kwargs)

    def test_mutation_without_custom_header_is_403_and_never_reaches_api(self):
        client = self.build_client()
        reply = client.post('/api/orders', json={}, headers={'Origin': 'http://localhost:5173'})
        self.assertEqual(reply.status_code, 403)
        self.api.request.assert_not_called()

    def test_all_mutating_methods_are_guarded(self):
        client = self.build_client()
        for method in ('post', 'put', 'patch', 'delete'):
            with self.subTest(method=method):
                reply = getattr(client, method)('/api/cart/1', json={})
                self.assertEqual(reply.status_code, 403)
        self.api.request.assert_not_called()

    def test_foreign_origin_is_403_but_trailing_slash_on_allowed_origin_is_fine(self):
        client = self.build_client()
        self.assertEqual(self.post(client, {'Origin': 'http://evil.example'}).status_code, 403)
        self.api.request.assert_not_called()
        self.assertEqual(self.post(client, {'Origin': 'http://localhost:5173/'}).status_code, 200)

    def test_custom_allowed_origins_are_honoured(self):
        client = self.build_client(allowed_origins={'https://kafe.example'})
        self.assertEqual(self.post(client, {'Origin': 'http://localhost:5173'}).status_code, 403)
        self.assertEqual(self.post(client, {'Origin': 'https://kafe.example'}).status_code, 200)

    def test_cross_site_fetch_metadata_is_403(self):
        client = self.build_client()
        self.assertEqual(self.post(client, {'Sec-Fetch-Site': 'cross-site'}).status_code, 403)
        self.assertEqual(self.post(client, {'Sec-Fetch-Site': 'same-origin'}).status_code, 200)

    def test_content_type_must_be_json(self):
        client = self.build_client()
        reply = self.post(client, data='a=1', json=None, content_type='text/plain')
        self.assertEqual(reply.status_code, 415)
        reply = self.post(client, data='{"a": 1}', json=None, content_type='application/json; charset=utf-8')
        self.assertEqual(reply.status_code, 200)

    def test_transfer_encoding_is_rejected(self):
        client = self.build_client()
        reply = self.post(client, {'Transfer-Encoding': 'chunked'})
        self.assertEqual(reply.status_code, 400)
        self.api.request.assert_not_called()

    def test_invalid_json_and_invalid_utf8_are_400(self):
        client = self.build_client()
        for payload in (b'{bad json', b'\xff\xfe'):
            with self.subTest(payload=payload):
                reply = self.post(client, json=None, data=payload, content_type='application/json')
                self.assertEqual(reply.status_code, 400)
                self.assertEqual(reply.get_json(), {'error': 'JSON tidak valid.'})
        self.api.request.assert_not_called()

    def test_empty_body_becomes_empty_object(self):
        client = self.build_client()
        self.post(client, json=None, data=b'', content_type='application/json')
        self.assertEqual(self.api.request.call_args.args[2], {})

    def test_content_length_header_validation(self):
        client = self.build_client()
        cases = {'abc': 400, '-1': 413, str(MAX_BODY + 1): 413}
        for value, expected in cases.items():
            with self.subTest(content_length=value):
                reply = client.post(
                    '/api/orders',
                    headers=API_HEADERS,
                    data=b'{}',
                    content_type='application/json',
                    environ_overrides={'CONTENT_LENGTH': value},
                )
                self.assertEqual(reply.status_code, expected)
        self.api.request.assert_not_called()

    def test_overlong_url_is_414(self):
        client = self.build_client()
        reply = client.get('/api/menus?q=' + 'a' * 3000)
        self.assertEqual(reply.status_code, 414)
        self.api.request.assert_not_called()

    def test_get_requests_do_not_need_the_custom_header(self):
        client = self.build_client()
        self.assertEqual(client.get('/api/menus').status_code, 200)
        self.api.request.assert_called_once()

    def test_non_api_mutations_are_405(self):
        client = self.build_client()
        self.assertEqual(client.post('/nowhere', json={}).status_code, 405)


class ApiForwardingTests(ServerTestCase):
    def test_request_is_forwarded_with_method_path_body_cookie_and_ip(self):
        client = self.build_client()
        client.set_cookie('donnih_session', 'tok123')
        client.post('/api/cart?x=1', json={'menu_id': 1}, headers=API_HEADERS)
        method, target, body, token, ip = self.api.request.call_args.args
        self.assertEqual((method, body, token, ip), ('POST', {'menu_id': 1}, 'tok123', '127.0.0.1'))
        self.assertTrue(target.startswith('/api/cart?'))
        self.assertIn('x=1', target)

    def test_missing_cookie_forwards_empty_token(self):
        client = self.build_client()
        client.get('/api/menus')
        self.assertEqual(self.api.request.call_args.args[3], '')

    def test_json_response_is_utf8_and_not_ascii_escaped(self):
        client = self.build_client()
        self.api.request.return_value = Response({'nama': 'Kopi Susu ☕'}, 201)
        reply = client.get('/api/menus')
        self.assertEqual(reply.status_code, 201)
        self.assertEqual(reply.content_type, 'application/json; charset=utf-8')
        self.assertIn('☕'.encode(), reply.data)


class SessionCookieTests(ServerTestCase):
    def cookie_for(self, session: str | None, **options: Any) -> str | None:
        client = self.build_client(**options)
        self.api.request.return_value = Response({'user': None}, 200, session)
        return client.get('/api/auth/me').headers.get('Set-Cookie')

    def test_login_cookie_flags(self):
        cookie = self.cookie_for('abc')
        assert cookie is not None
        self.assertIn('donnih_session=abc', cookie)
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=Lax', cookie)
        self.assertIn('Path=/', cookie)
        self.assertIn('Max-Age=604800', cookie)  # 168 hours
        self.assertNotIn('Secure', cookie)

    def test_secure_flag_and_custom_lifetime(self):
        cookie = self.cookie_for('abc', secure_cookie=True, session_hours=1)
        assert cookie is not None
        self.assertIn('Secure', cookie)
        self.assertIn('Max-Age=3600', cookie)

    def test_empty_session_clears_the_cookie(self):
        cookie = self.cookie_for('')
        assert cookie is not None
        self.assertIn('Max-Age=0', cookie)

    def test_no_session_means_no_cookie(self):
        self.assertIsNone(self.cookie_for(None))


class ErrorHandlingTests(ServerTestCase):
    def test_api_error_becomes_json_with_its_status(self):
        client = self.build_client()
        self.api.request.side_effect = ApiError(404, 'Menu tidak ditemukan.')
        reply = client.get('/api/menus/1')
        self.assertEqual(reply.status_code, 404)
        self.assertEqual(reply.get_json(), {'error': 'Menu tidak ditemukan.'})

    def test_database_errors_are_503_without_internal_detail(self):
        client = self.build_client()
        self.api.request.side_effect = PyMongoError('mongodb://user:pass@host exploded')
        with self.assertLogs('donnih', level='ERROR'):
            reply = client.get('/api/menus')
        self.assertEqual(reply.status_code, 503)
        self.assertNotIn(b'pass@host', reply.data)

    def test_unexpected_errors_are_generic_500(self):
        client = self.build_client()
        self.api.request.side_effect = RuntimeError('rahasia internal')
        with self.assertLogs('donnih', level='ERROR'):
            reply = client.get('/api/menus')
        self.assertEqual(reply.status_code, 500)
        self.assertNotIn(b'rahasia', reply.data)
        self.assertIn('error', reply.get_json())


class SecurityHeaderTests(ServerTestCase):
    def assert_headers(self, reply):
        self.assertEqual(reply.headers['X-Content-Type-Options'], 'nosniff')
        self.assertEqual(reply.headers['X-Frame-Options'], 'DENY')
        self.assertEqual(reply.headers['Referrer-Policy'], 'same-origin')
        self.assertEqual(reply.headers['Content-Security-Policy'], CONTENT_SECURITY_POLICY)
        self.assertIn('camera=()', reply.headers['Permissions-Policy'])

    def test_present_on_api_static_and_error_responses(self):
        client = self.build_client()
        for reply in (
            client.get('/api/menus'),
            client.get('/'),
            client.get('/missing.png'),
            client.post('/api/orders', json={}),
        ):
            with self.subTest(status=reply.status_code):
                self.assert_headers(reply)

    def test_api_responses_are_not_cached(self):
        client = self.build_client()
        self.assertEqual(client.get('/api/menus').headers['Cache-Control'], 'no-store')

    def test_csp_blocks_framing_and_third_party_scripts(self):
        self.assertIn("default-src 'self'", CONTENT_SECURITY_POLICY)
        self.assertIn("frame-ancestors 'none'", CONTENT_SECURITY_POLICY)
        self.assertIn("object-src 'none'", CONTENT_SECURITY_POLICY)
        self.assertTrue(re.search(r"script-src 'self'(;|$)", CONTENT_SECURITY_POLICY))


class StaticFileTests(ServerTestCase):
    def test_root_and_unknown_routes_fall_back_to_the_spa_index(self):
        client = self.build_client()
        for path in ('/', '/menu/42', '/orders'):
            with self.subTest(path=path):
                reply = client.get(path)
                self.assertEqual(reply.status_code, 200)
                self.assertEqual(reply.data, b'<html>spa</html>')
                self.assertTrue(reply.content_type.startswith('text/html'))

    def test_assets_get_the_right_content_type(self):
        client = self.build_client()
        self.assertTrue(client.get('/assets/app.js').content_type.startswith('text/javascript'))
        self.assertTrue(client.get('/assets/app.css').content_type.startswith('text/css'))

    def test_missing_file_with_extension_is_404_not_the_spa(self):
        client = self.build_client()
        reply = client.get('/assets/missing.js')
        self.assertEqual(reply.status_code, 404)
        self.assertIn('error', reply.get_json())

    def test_dotfiles_and_path_traversal_never_leak(self):
        client = self.build_client()
        for path in ('/.hidden.txt', '/.env', '/assets/.hidden', '/../secret.txt', '/%2e%2e/secret.txt'):
            with self.subTest(path=path):
                reply = client.get(path)
                self.assertEqual(reply.status_code, 404)
                self.assertNotIn(b'TOPSECRET', reply.data)
                self.assertNotIn(b'hidden', reply.data)

    def test_missing_build_returns_503_hint(self):
        client = self.build_client()
        (self.root / 'frontend' / 'dist' / 'index.html').unlink()
        reply = client.get('/')
        self.assertEqual(reply.status_code, 503)
        self.assertIn('Frontend belum dibangun', reply.get_json()['error'])

    def test_uploads_are_served_from_the_database_with_caching(self):
        client = self.build_client()
        fake = FakeDb(
            uploads=[
                {'path': '/uploads/a.png', 'content': b'PNGDATA', 'mime_type': 'image/png'},
                {'path': '/uploads/b.bin', 'content': b'RAW'},
                {'path': '/uploads/c.webp', 'content': b'WEBP', 'content_type': 'image/webp'},
            ]
        )
        with patch('backend.server.connect', return_value=fake):
            png = client.get('/uploads/a.png')
            raw = client.get('/uploads/b.bin')
            webp = client.get('/uploads/c.webp')
            missing = client.get('/uploads/zzz.png')
        self.assertEqual((png.status_code, png.data, png.content_type), (200, b'PNGDATA', 'image/png'))
        self.assertEqual(png.headers['Cache-Control'], 'public, max-age=3600')
        self.assertEqual(raw.content_type, 'application/octet-stream')
        self.assertEqual(webp.content_type, 'image/webp')
        self.assertEqual(missing.status_code, 404)


if __name__ == '__main__':
    unittest.main()
