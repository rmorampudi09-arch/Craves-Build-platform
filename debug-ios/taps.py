"""taps.py GROUP: uses the app by hand (taps, typing, pop-ups on pop-ups) and photographs each step."""
import json, subprocess, sys, time, traceback
from ios import *
ids = json.loads(subprocess.run(['node', '-e', "const i=require('./debug-ios/mock/ids');console.log(JSON.stringify({o:[0,1,2,3,4,5,6,7,8,9,10].map(n=>i.order(n)),k:[0,1,2,3,4].map(n=>i.kitchen(n)),d:Array.from({length:41},(_,n)=>i.dish(n)),p:[0,1,2,3].map(n=>i.plan(n))}))"], capture_output=True, text=True, check=True).stdout)
o, k, d, p = (ids[x] for x in 'okdp'); P, CP = 'Profile', ['ChefTabs', 'Profile']
def step(name, wait=.8): time.sleep(wait); shot(name); ns = nodes(); say(f'  [{name}] {words(ns)[:900]}'); alive(name); return ns
def pick_photo(name):
    """Apple's own photo window: not always readable, so by place."""
    time.sleep(3); step(name + '-photos'); W, H = size()
    if find('^Choose$|^Cancel$|^Photos$|^Collections$|^Recents$') is None: say('  photo window not readable or not open')
    xy(W * .17, H * .42, 3); step(name + '-crop')
    if not tap('^Choose$', need=False, tries=2): tap('^Add$|^Done$', need=False, tries=2)
    time.sleep(3); step(name + '-after')

def signin():
    step('in-welcome'); tap('customer'); step('in-role'); tap('^Continue|Continue as', need=False, tries=3); step('in-phone')
    tap('Phone number'); step('in-phone-keyboard'); typ('9000000000'); step('in-phone-typed'); tap('^Send OTP'); step('in-otp', 3); typ('12345'); step('in-otp-typed')
    tap('Edit phone number'); step('in-otp-edit'); tap('Use email'); step('in-email'); tap('^Email address'); typ('qa@example.com'); step('in-email-keyboard'); tap('^Password'); typ('pass1234'); step('in-email-password')
    tap('Forgot', need=False); step('in-forgot'); tap('^Back|Go back', need=False); tap('Need help', need=False); step('in-help')
def signin_done():
    tap('customer'); tap('^Continue|Continue as', need=False, tries=3); tap('Phone number'); typ('9000000000'); tap('^Send OTP', wait=4); typ('123456'); time.sleep(3)
    if find('^Verify'): tap('^Verify')
    step('in-done', 8)
def location():
    nav(['Home', 'CustomerHomeRoot']); tap('^Delivering to'); step('loc-sheet'); tap('Add (a )?new address|Add address|Search'); step('loc-search', 2); see('area, street|landmark', 'address page opens after the sheet closes')
    tap('area, street|landmark'); typ('Madhapur'); step('loc-typed', 2.5); tap('Set location on the map', need=False); step('loc-map', 5); tap('Confirm location'); step('loc-details', 2)
    n = find('house|flat'); tap('house|flat', need=False); typ('Flat 12'); step('loc-details-keyboard'); scroll_to('^Save'); tap('^Save'); step('loc-saved', 2); see('Done', 'saved message shows'); tap('^Done$'); step('loc-closed', 2); gone('^Save', 'address page closed'); tap('^Delivering to'); step('loc-reopen')
def food():
    nav(['Home', 'CustomerHomeRoot']); tap('^Food type'); step('food-type'); tap('Vegetarian'); step('food-type-picked'); tap('^Filters'); step('food-filter', 2); tap('Under|Rating|4\\+|Veg', need=False, tries=2); edge(); step('food-filter-swipe-back'); tap('Keep editing', need=False, tries=2); step('food-filter-kept'); tap('^Back|Close|Go back', need=False)
    nav(['Home', 'CustomerHomeSearch']); typ('biryani'); step('food-search', 2.5); axe('key', 40); step('food-search-go', 1.5)
def cart():
    nav(['Home', 'CustomerCart']); step('cart-1'); scroll_to('coupon'); step('cart-coupon-row'); tap('coupon'); step('cart-coupons', 2); tap('^Coupon code'); typ('CRAVES'); step('cart-coupons-keyboard'); axe('key', 40); time.sleep(1)
    tap('^Details of'); step('cart-coupon-details'); tap('Close details|Close', need=False); tap('^Apply$', last=False, wait=.2); step('cart-coupon-applied', 1.6); see('APPLIED$|^Done$', '"Coupon applied" message shows'); tap('^Done$', need=False); step('cart-after-coupon')
    scroll_to('Checkout|Place order|Pay'); tap('^(Go to )?Checkout|^Continue to', need=False); step('cart-checkout', 3); edge(); step('cart-swipe-back', 2); see('View Cart|Checkout|Clear cart', 'swipe back from Checkout goes to the cart'); tap('^Clear cart', need=False, tries=1); step('cart-swipe-back-tap'); tap('^Cancel|^Keep', need=False, tries=2); nav(['Home', 'CustomerCart']); tap('^(Go to )?Checkout|^Continue to', need=False); time.sleep(3); scroll_to('^Pay|Place order'); step('cart-pay'); tap('^Pay|^Place order', need=False); step('cart-razorpay', 8)
def dish():
    nav(['Home', 'CustomerKitchenProfile', {'kitchenId': k[2]}]); step('dish-kitchen'); nav(['Home', 'CustomerDishDetail', {'menuItemId': d[12]}]); step('dish-sheet'); tap('^Add'); step('dish-added', 1.5); see('Replace your cart|Keep cart|View Cart', 'cart question or cart button'); tap('^Replace$', need=False); step('dish-replaced', 2)
    nav(['Home', 'CustomerDishDetail', {'menuItemId': d[13]}]); scroll_to('list'); tap('Add to a list|Save to|list', need=False); step('dish-list'); tap('Report', need=False); step('dish-report')
def orders():
    nav(['Orders', 'CustomerOrderDetail', {'orderId': o[1]}]); scroll_to('Cancel order|Cancel'); tap('^Cancel( this)? order', need=False); step('ord-cancel'); tap('^Keep|^No|^Back', need=False)
    nav(['Orders', 'CustomerOrderDetail', {'orderId': o[7]}]); scroll_to('Download receipt'); tap('Download receipt'); step('ord-receipt', 4); W, H = size(); tap('^Close$', need=False, tries=2); xy(W / 2, 60)
    nav(['Orders', 'CustomerOrderDetail', {'orderId': o[7]}]); scroll_to('problem|wrong'); tap('Report a problem|problem|wrong'); step('ord-problem', 2); tap('What happened'); typ('The curry was cold'); step('ord-problem-keyboard')
    if scroll_to('photo'): tap('photo'); pick_photo('ord-problem')
def profile():
    nav([P, 'CustomerProfileRoot']); tap('^Group orders'); step('pro-group', 2); tap('Join code|Code from'); typ('ABCD'); step('pro-group-keyboard'); tap('^Close$', need=False); step('pro-group-closed')
    nav([P, 'CustomerProfileRoot']); tap('^Party'); step('pro-party', 2); tap('^Close|^Back', need=False); tap('^Team meals'); step('pro-team', 2); tap('^Close|^Back', need=False)
    nav([P, 'CustomerShareInvitation']); tap('Share|More', last=False); step('pro-share', 3); W, H = size(); tap('^Close$', need=False, tries=2); xy(W / 2, 60); step('pro-share-closed')
    nav([P, 'CustomerProfileEdit']); tap('Last name'); step('pro-edit-keyboard'); typ('x'); tap('^Back|Go back'); step('pro-discard'); tap('Discard', need=False); nav([P, 'CustomerSettingsDeleteAccount']); step('pro-delete'); scroll_to('Delete|Continue'); tap('^Delete|^Continue', last=True, need=False); step('pro-delete-next', 2)
    nav([P, 'CustomerSettings']); scroll_to('Log out'); tap('^Log out'); step('pro-logout'); tap('^Cancel|^Stay', need=False)
def plans():
    S = 'CustomerSettingsSubscription'; nav([P, S, 'MealPlanReview', {'planId': p[1]}]); tap('^Change'); step('plan-date'); tap('^Close|Cancel', need=False); step('plan-date-closed')
    nav([P, S, 'CustomPlanBuilder']); tap('Add meal on Monday'); step('plan-add', 2); nav([P, S, 'MealPlanPayment', {'planId': p[1]}]); scroll_to('^Pay'); tap('^Pay', need=False); step('plan-razorpay', 8)
def chef_orders():
    nav(['ChefTabs', 'Dashboard']); tap('^Kitchen status'); step('chf-status'); tap('^Close kitchen', need=False); step('chf-status-close'); tap('^Cancel|^Keep', need=False)
    nav(['ChefTabs', 'Orders', 'ChefOrdersNew']); tap('^Accept'); step('chf-accept', 2); tap('^Cancel|Not yet', need=False); tap('^Reject'); step('chf-reject'); tap('Something else|Other', need=False); tap('Note for the customer', need=False); typ('Sorry'); step('chf-reject-keyboard'); tap('^Keep order', need=False)
    nav(['ChefOrderDetail', {'orderId': o[3]}]); tap('^Call customer', need=False); step('chf-call', 2); scroll_to('address in Maps'); tap('address in Maps', need=False); step('chf-maps', 4); launch(); step('chf-back', 3)
def chef_menu():
    nav(['ChefAddMenuItem']); tap('^Add a photo'); step('chm-sheet'); tap('^Choose from gallery'); pick_photo('chm-photo'); tap('Dish name'); typ('Lemon rice'); step('chm-name-keyboard'); scroll_to('Description|What.s in it'); tap('Description|What.s in it', need=False); step('chm-about-keyboard'); typ('Fresh'); step('chm-typed')
    scroll_to('Price'); tap('Price', need=False); step('chm-price-keyboard'); tap('^Close$|Go back', need=False); step('chm-leave'); tap('Discard|Leave', need=False)
    nav(['ChefEditMenuItem', {'menuItemId': d[1]}]); tap('^Dish options'); step('chm-options'); tap('Delete', need=False); step('chm-delete'); tap('^Cancel|^Keep', need=False); nav(['ChefTabs', 'Menu']); tap('Read dishes from a menu photo'); step('chm-read'); tap('gallery|photo', need=False, tries=2); step('chm-read-2', 3)
def chef_more():
    nav([*CP, 'ChefEditProfile']); step('cho-edit'); scroll_to('[Kk]itchen photo'); tap('kitchen photo|Add a photo|Add photo', need=False); step('cho-photo-sheet'); tap('^Take a photo', need=False); step('cho-camera', 3); tap('^Cancel|OK', need=False); tap('address', need=False); step('cho-address')
    nav(['ChefTabs', 'Earnings']); tap('^Withdraw'); step('cho-withdraw'); tap('^Close', need=False); nav([*CP, 'ChefKitchenSchedule']); step('cho-hours'); tap('Monday|^Mon', need=False); step('cho-hours-day'); nav(['ChefMealHours']); tap('Breakfast starts'); step('cho-time'); tap('^Close|^Cancel|^Done', need=False)
    nav(['ChefSupportChat']); tap('Type your message|Write your message'); typ('Hello'); step('cho-chat-keyboard'); nav(['ChefTabs', 'Earnings']); scroll_to('Pick dates'); tap('Pick dates', need=False); step('cho-dates')
def onboarding():
    step('onb-1'); W, H = size()
    for n in range(2, 6): down(); step(f'onb-{n}')
    for _ in range(5): up()
    for label in ('Date of birth', 'Video language', 'Start|Continue', 'About you|Your details'): 
        if scroll_to(label, 3): tap(label, need=False); step('onb-' + label.split('|')[0].replace(' ', '-').lower(), 1.5); tap('^Cancel|^Close', need=False, tries=2)
GROUPS = {'NONE': [signin], 'DONE': [signin_done], 'CUSTOMER': [location, food, dish, cart, orders, profile, plans], 'CHEF': [chef_orders, chef_menu, chef_more], 'NEWCHEF': [onboarding]}
only = sys.argv[2].split(',') if len(sys.argv) > 2 and sys.argv[2] else None
for job in GROUPS[sys.argv[1]]:
    if only and job.__name__ not in only: continue
    say(f'## {job.__name__}'); t = time.time()
    try: job()
    except Exception: say('  SCRIPT ERROR', traceback.format_exc()[-600:])
    say(f'  ({round(time.time() - t)} s)'); launch() if not alive(job.__name__) else None
    if job is not GROUPS[sys.argv[1]][-1]:  # each journey starts from a fresh app, so a stuck pop-up cannot spoil the next one
        sh('xcrun', 'simctl', 'terminate', U, 'com.cravesapp'); time.sleep(1); launch(); time.sleep(14)
