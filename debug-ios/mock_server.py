"""Pretend Craves server for the simulated iPhone: made-up people only. The role comes from the command line."""
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROLE = sys.argv[1]
ID = '11111111-1111-4111-8111-111111111111'
KITCHEN = '22222222-2222-4222-8222-222222222222'
NOW = '2026-12-29T06:00:00Z'
IDENTITY = {'id': ID, 'firebaseUid': 'mock', 'phoneNumber': '+919000000000', 'email': None, 'emailVerified': False,
            'displayName': 'Test Person', 'status': 'ACTIVE', 'roles': ['CUSTOMER', 'CHEF'], 'lastLoginAt': NOW, 'pendingDeletion': None}
TOKENS = {'tokenType': 'Bearer', 'accessToken': 'mock-access', 'expiresIn': 3600, 'refreshToken': 'mock-refresh',
          'refreshTokenExpiresAt': '2027-12-29T06:00:00Z', 'identity': IDENTITY}


def dish(n, food):
    return {'id': f'33333333-3333-4333-8333-33333333333{n}', 'kitchenId': KITCHEN, 'kitchenName': 'Test Kitchen',
            'kitchenDisplayName': 'Test Kitchen', 'areaName': 'Test Area', 'city': 'Test City', 'state': 'Test State',
            'kitchenLatitude': 17.4, 'kitchenLongitude': 78.4, 'distanceMeters': 300, 'itemName': f'Test Dish {n}',
            'description': 'Test', 'category': 'LUNCH', 'foodType': food, 'price': 120, 'currency': 'INR', 'servesCount': 1,
            'preparationTimeMinutes': 30, 'spiceLevel': 'MILD', 'unitPackageWeightGrams': None, 'thermoboxRequired': False,
            'primaryImageUrl': None}


def answer(path, q):
    ms = int(time.time() * 1000)
    if path == '/debug/role': return {'role': ROLE}
    if path.endswith('/otp/send'): return {'challengeId': 'a' * 43, 'expiresAt': ms + 600000, 'resendAvailableAt': ms + 30000}
    if path.endswith('/otp/verify'): return {'firebaseCustomToken': 'x' * 200}
    if path.endswith('/firebase/exchange') or path.endswith('/auth/refresh'): return TOKENS
    if path.endswith('/auth/me'): return {'identity': IDENTITY}
    if path.endswith('/customer/profile'):
        return {'id': ID, 'identityId': ID, 'registeredPhoneNumber': '+919000000000', 'firstName': 'Test', 'lastName': 'Person',
                'email': None, 'createdAt': NOW, 'updatedAt': NOW}
    if path.endswith('/chef/application'): return {'id': ID, 'identityId': ID, 'status': 'APPROVED', 'documents': []}
    if path.endswith('/addresses/recommendation'):
        return {'locationType': 'LIVE_GPS', 'latitude': float(q['latitude'][0]), 'longitude': float(q['longitude'][0]),
                'selectedSavedAddress': None, 'distanceMeters': None, 'matchRadiusMeters': 100}
    if path.endswith('/discovery/menu-items'):
        page, size = int(q['page'][0]), int(q['size'][0])
        return {'latitude': float(q['latitude'][0]), 'longitude': float(q['longitude'][0]), 'radiusMeters': int(q['radiusMeters'][0]),
                'page': {'page': page, 'size': size, 'totalElements': 3, 'totalPages': 1, 'hasNext': False},
                'menuItems': [dish(1, 'VEG'), dish(2, 'NON_VEG'), dish(3, 'EGG')]}
    return None


class Handler(BaseHTTPRequestHandler):
    def reply(self):
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        url = urlparse(self.path)
        body = answer(url.path, parse_qs(url.query))
        data = json.dumps(body or {'code': 'NOT_FOUND', 'message': 'Not in the pretend server'}).encode()
        self.send_response(200 if body else 404)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        print(time.strftime('%H:%M:%S'), self.command, self.path.split('?')[0], 200 if body else 404, flush=True)

    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = reply

    def log_message(self, *args): pass


ThreadingHTTPServer(('127.0.0.1', 8787), Handler).serve_forever()
