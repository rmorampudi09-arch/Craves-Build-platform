"""shoot.py ROLE OUT: opens each screen in the simulated iPhone and takes a full-size picture."""
import json, os, subprocess, sys, time, urllib.request
role, out = sys.argv[1:]
ids = json.loads(subprocess.run(['node', '-e', "const i=require('./debug-ios/mock/ids');console.log(JSON.stringify({o:[0,1,2,3,4,5,6,7,8].map(n=>i.order(n)),k:[0,1,2].map(n=>i.kitchen(n)),d:Array.from({length:13},(_,n)=>i.dish(n)),p:[0,1].map(n=>i.plan(n))}))"], capture_output=True, text=True, check=True).stdout)
S = 'CustomerSettingsSubscription'
P, M = 'Profile', 'MealPlans'
SCREENS = {
    'CUSTOMER': [('home', ['Home', 'CustomerHomeRoot']), ('home-scrolled', 1000), ('kitchens', ['Chefs', 'CustomerChefsRoot']), ('orders', ['Orders', 'CustomerOrdersRoot']), ('profile', [P, 'CustomerProfileRoot']),
                 ('search', ['Home', 'CustomerHomeSearch']), ('ask', ['Home', 'CustomerAskCraves']), ('notifications', ['Home', 'CustomerNotifications']),
                 ('order', ['Orders', 'CustomerOrderDetail', {'orderId': ids['o'][1]}]), ('tracking', ['Orders', 'CustomerOrderTracking', {'orderId': ids['o'][1]}]),
                 ('plans', [P, S, M]), ('plan', [P, S, 'MealPlanDetail', {'planId': ids['p'][1]}]), ('plan-builder', [P, S, 'CustomPlanBuilder']),
                 ('profile-edit', [P, 'CustomerProfileEdit']), ('taste', [P, 'CustomerTaste']), ('addresses', [P, 'CustomerAddresses']), ('favorites', [P, 'CustomerFavorites']),
                 ('settings', [P, 'CustomerSettings']), ('support-chat', [P, 'CustomerSupportChat']), ('referral', [P, 'CustomerSettingsReferral']), ('payments', [P, 'CustomerPaymentMethods']),
                 ('kitchen', ['Home', 'CustomerKitchenProfile', {'kitchenId': ids['k'][1]}]), ('kitchen-scrolled', 900), ('cart', ['Home', 'CustomerCart']),
                 ('dish', ['Home', 'CustomerDishDetail', {'menuItemId': ids['d'][2]}])],
    'CHEF': [('chef-home', ['ChefTabs', 'Dashboard']), ('chef-orders', ['ChefTabs', 'Orders']), ('chef-menu', ['ChefTabs', 'Menu']), ('chef-earnings', ['ChefTabs', 'Earnings']),
             ('chef-profile', ['ChefTabs', P, 'ChefProfileHome']), ('chef-schedule', ['ChefTabs', P, 'ChefKitchenSchedule']), ('chef-edit-profile', ['ChefTabs', P, 'ChefEditProfile']),
             ('chef-add-dish', ['ChefAddMenuItem']), ('chef-plan-editor', ['ChefMealPlanEditor', {}]), ('chef-meal-hours', ['ChefMealHours'])],
}
def shot(name):
    subprocess.run(['xcrun', 'simctl', 'io', os.environ['UDID'], 'screenshot', f'{out}/{name}.png'], check=True, capture_output=True)
def nav(path):
    if isinstance(path, int):
        return urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:4010/__nav', json.dumps({'scroll': path}).encode(), {'content-type': 'application/json'})).read()
    names = [x for x in path if isinstance(x, str)]
    node = next((x for x in path if isinstance(x, dict)), None)
    for i, x in enumerate(reversed(names)):
        node = {'name' if i == len(names) - 1 else 'screen': x, 'params': node}
    urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:4010/__nav', json.dumps(node).encode(), {'content-type': 'application/json'})).read()
for n in range(4):
    time.sleep(7); shot(f'{role.lower()}-start{n}')
for name, path in SCREENS[role]:
    nav(path); time.sleep(2.5); nav(path); time.sleep(5); shot(name)
