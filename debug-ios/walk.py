"""walk.py ROLE PAGES [names]: opens every screen, photographs it page by page, lists its words and layout faults."""
import json, subprocess, sys, time
from ios import *
role, pages = sys.argv[1], int(sys.argv[2]); only = sys.argv[3].split(',') if len(sys.argv) > 3 and sys.argv[3] else None
ids = json.loads(subprocess.run(['node', '-e', "const i=require('./debug-ios/mock/ids');console.log(JSON.stringify({o:[0,1,2,3,4,5,6,7,8,9,10].map(n=>i.order(n)),k:[0,1,2,3,4].map(n=>i.kitchen(n)),d:Array.from({length:41},(_,n)=>i.dish(n)),p:[0,1,2,3].map(n=>i.plan(n)),s:[0,1,2,3].map(n=>i.subscription(n))}))"], capture_output=True, text=True, check=True).stdout)
o, k, d, p, s = (ids[x] for x in 'okdps'); P, S = 'Profile', 'CustomerSettingsSubscription'
CUSTOMER = [
 ('home', ['Home', 'CustomerHomeRoot']), ('search', ['Home', 'CustomerHomeSearch']), ('ask', ['Home', 'CustomerAskCraves']), ('notif', ['Home', 'CustomerNotifications']), ('filter', ['Home', 'CustomerFilterSort', {'origin': 'HOME'}]),
 ('kitchen', ['Home', 'CustomerKitchenProfile', {'kitchenId': k[2]}]), ('dish', ['Home', 'CustomerDishDetail', {'menuItemId': d[11]}]), ('ingr', ['Home', 'CustomerDishIngredients', {'menuItemId': d[11]}]), ('cart', ['Home', 'CustomerCart']), ('paym', ['Home', 'CustomerPaymentMethods']), ('chefs', ['Chefs', 'CustomerChefsRoot']),
 ('orders', ['Orders', 'CustomerOrdersRoot']), *[(f'order{n}', ['Orders', 'CustomerOrderDetail', {'orderId': o[n]}]) for n in (1, 2, 3, 5, 7, 8)], ('track2', ['Orders', 'CustomerOrderTracking', {'orderId': o[2]}]), ('review7', ['Orders', 'CustomerOrderReview', {'orderId': o[7]}]),
 ('prof', [P, 'CustomerProfileRoot']), ('pedit', [P, 'CustomerProfileEdit']), ('taste', [P, 'CustomerTaste']), ('addr', [P, 'CustomerAddresses']), ('fav', [P, 'CustomerFavorites']), ('sett', [P, 'CustomerSettings']), ('snotif', [P, 'CustomerSettingsNotifications']), ('spriv', [P, 'CustomerSettingsPrivacySecurity']),
 ('sdel', [P, 'CustomerSettingsDeleteAccount']), ('spass', [P, 'CustomerSettingsChangePassword']), ('slang', [P, 'CustomerSettingsLanguage']), ('sapp', [P, 'CustomerSettingsAppearance']), ('sabout', [P, 'CustomerSettingsAbout']), ('sshare', [P, 'CustomerSettingsShare']), ('sref', [P, 'CustomerSettingsReferral']), ('sinv', [P, 'CustomerShareInvitation']), ('ssup', [P, 'CustomerSettingsSupport']), ('sterms', [P, 'CustomerSettingsLegal', {'document': 'terms'}]), ('sprivacy', [P, 'CustomerSettingsLegal', {'document': 'privacy'}]), ('schat', [P, 'CustomerSupportChat']),
 ('mplans', [P, S, 'MealPlans']), ('mpd', [P, S, 'MealPlanDetail', {'planId': p[1]}]), ('mprev', [P, S, 'MealPlanReview', {'planId': p[1]}]), ('mpaddr', [P, S, 'MealPlanAddress']), ('mppay', [P, S, 'MealPlanPayment', {'planId': p[1]}]), ('mpact', [P, S, 'MealPlanActivated', {'subscriptionId': s[1]}]), ('mymp', [P, S, 'MyMealPlan', {'subscriptionId': s[1]}]), ('mphist', [P, S, 'MealPlanHistory']), ('mphow', [P, S, 'MealPlanHowItWorks']), ('cpb', [P, S, 'CustomPlanBuilder']), ('cppick', [P, S, 'CustomPlanPickChef', {'isoDayOfWeek': 1}]),
]
CP = ['ChefTabs', P]
CHEF = [
 ('cdash', ['ChefTabs', 'Dashboard']), ('cord', ['ChefTabs', 'Orders', 'ChefOrdersNew']), ('cprep', ['ChefTabs', 'Orders', 'ChefOrdersPreparing']), ('cready', ['ChefTabs', 'Orders', 'ChefOrdersReady']), ('csched', ['ChefTabs', 'Orders', 'ChefOrdersScheduled']), ('cpast', ['ChefTabs', 'Orders', 'ChefOrdersCompleted']),
 ('cmenu', ['ChefTabs', 'Menu']), ('cplans', ['ChefTabs', 'Menu', {'segment': 'plans'}]), ('cearn', ['ChefTabs', 'Earnings']), ('cprof', [*CP, 'ChefProfileHome']), ('cdish', ['ChefAddMenuItem']), ('cdishv', ['ChefMenuItemDetail', {'menuItemId': d[1]}]), ('cdishe', ['ChefEditMenuItem', {'menuItemId': d[1]}]), ('cplane', ['ChefMealPlanEditor', {'planId': p[1]}]), ('cnotif', ['ChefNotifications']),
 ('climits', ['ChefDailyLimits', {}]), ('chours', ['ChefMealHours']), ('creqs', ['ChefPlanRequests']), ('cticket', ['ChefSupportTicket', {}]), ('cchat', ['ChefSupportChat']),
 *[('c' + n, [*CP, r]) for n, r in [('biz', 'ChefBusinessInformation'), ('payh', 'ChefPayoutHistory'), ('pref', 'ChefAppPreferences'), ('sup', 'ChefSupport'), ('ref', 'ChefReferral'), ('refe', 'ChefReferralEarnings'), ('hrs', 'ChefKitchenSchedule'), ('rev', 'ChefReviews'), ('sec', 'ChefSecurity'), ('del', 'ChefDeleteAccount'), ('bank', 'ChefBankAccount'), ('pedit', 'ChefEditProfile')]],
 *[(f'co{n}', ['ChefOrderDetail', {'orderId': o[n]}]) for n in (1, 2, 3, 4, 5, 6, 8)],
]
def settle():
    prev = None; ns = {}
    for _ in range(6):
        ns = nodes(); cur = ns.get('words')
        if cur and cur == prev: break
        prev = cur; time.sleep(.5)
    return ns
ready()
for name, path in (CUSTOMER if role == 'CUSTOMER' else CHEF):
    if only and name not in only: continue
    nav(path, pop=role == 'CUSTOMER'); ns = settle(); say(f'## {name}: {words(ns)[:1500]}'); alive(name); last = None
    for n in range(1, pages + 1):
        if ns.get('words') == last: break
        shot(f'{name}-{n}'); last = ns.get('words')
        for x in ns.get('faults', []): say('   FAULT', x)
        for x in ns.get('errors', []): say('   ERROR', x)
        if n < pages: down(); ns = settle(); say(f'   p{n + 1}: {words(ns)[:900]}') if ns.get('words') != last else None
