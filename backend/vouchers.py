"""Voucher catalog maintained by developers and deployed with the application."""

# Add or edit voucher records here. CI/CD syncs this list to MongoDB on deploy.
# discount_type accepts 'percent' (1–100) or 'fixed' (integer Rupiah).
MANAGED_VOUCHERS = [
    {
        'code': 'HEMAT10',
        'discount_type': 'percent',
        'value': 10,
        'active': True,
        'expires_at': '2027-12-31T23:59:59+00:00',
    },
    {
        'code': 'POTONG5000',
        'discount_type': 'fixed',
        'value': 5000,
        'active': True,
        'expires_at': '2027-06-30T23:59:59+00:00',
    },
    {
        'code': 'PSOJOSJISHEMAT',
        'discount_type': 'fixed',
        'value': 10000,
        'active': True,
        'expires_at': '2027-06-30T23:59:59+00:00',
    },
    {
    'code': 'PSOPSO123',
    'discount_type': 'fixed',
    'value': 20000,
    'active': True,
    'expires_at': '2027-06-30T23:59:59+00:00',
    },
]