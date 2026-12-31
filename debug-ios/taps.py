"""taps.py GROUP: uses the app by hand (taps, typing, pop-ups on pop-ups) and photographs each step."""
import json, subprocess, sys, time, traceback
from ios import *
ids = json.loads(subprocess.run(['node', '-e', "const i=require('./debug-ios/mock/ids');console.log(JSON.stringify({o:[0,1,2,3,4,5,6,7,8,9,10].map(n=>i.order(n)),k:[0,1,2,3,4].map(n=>i.kitchen(n)),d:Array.from({length:41},(_,n)=>i.dish(n)),p:[0,1,2,3].map(n=>i.plan(n))}))"], capture_output=True, text=True, check=True).stdout)
o, k, d, p = (ids[x] for x in 'okdp'); P, CP = 'Profile', ['ChefTabs', 'Profile']
def step(name, wait=1.4):
    time.sleep(wait); shot(name); ns = nodes(); say(f'  [{name}] {words(ns)[:900]}')
    for x in ns.get('faults', []): say('   FAULT', x)
    for x in ns.get('errors', []): say('   ERROR', x)
    alive(name); return ns
def typ_go(): cmd('type', match=FIELD[0], submit=True, focus=False); time.sleep(.5)
def fresh(): sh('xcrun', 'simctl', 'terminate', U, 'com.cravesapp'); time.sleep(1); launch(); time.sleep(14)
def pick_photo(name, crop=False):
    """Apple's photo window is outside the app: a real finger picks the first photo."""
    step(name + '-photos', 5); W, H = size(); touch(W / 6, H * .5); step(name + '-photo-picked', 3)
    if crop: touch(W - 45, H - 71); step(name + '-photo-cropped', 3)
def signin():
    step('in-welcome'); tap('customer'); step('in-role'); tap('^Continue|Continue as', need=False, tries=3); step('in-phone')
    touch_field('Phone number'); step('in-phone-keyboard'); typ('9000000000'); step('in-phone-typed'); tap('^Send OTP'); step('in-otp', 3); tap('Verification code'); typ('12345'); step('in-otp-typed')
    tap('Edit phone number'); step('in-otp-edit'); tap('Use email'); step('in-email'); touch_field('^Email address'); typ('qa@example.com'); step('in-email-keyboard'); touch_field('^Password'); typ('pass1234'); step('in-email-password')
    tap('Forgot', need=False); step('in-forgot'); tap('^Back|Go back', need=False); tap('Need help', need=False); step('in-help')
def signin_done():
    tap('customer'); tap('^Continue|Continue as', need=False, tries=3); tap('Phone number'); typ('9000000000'); tap('^Send OTP', wait=4); tap('Verification code'); typ('123456'); time.sleep(3)
    if find('^Verify'): tap('^Verify')
    step('in-done', 8)
def location():
    nav(['Home', 'CustomerHomeRoot']); tap('^Delivering to'); step('loc-sheet'); tap('Add (a )?new address|Add address|Search'); step('loc-search', 2); see("Can't find it", 'address page opens after the sheet closes', pop=True)
    tap('area, street|landmark'); typ('Madhapur'); step('loc-typed', 2.5); tap('Set location on the map', need=False); step('loc-map', 5); W, H = size(); 
    for n, (x, y) in enumerate([(.5, .5), (.25, .3), (.7, .35)]):
        drag(W * x, H * y, W * x - 90, H * y - 70); step(f'loc-map-moved-{n}', 4)
        if not find('Set your delivery pin'): break
    tap('Confirm location', tries=10); step('loc-details', 2)
    touch_field('house|flat'); keys('Flat 12'); step('loc-details-keyboard')
    for field, words in (('Recipient name', 'Asha Rao'), ('Phone number', '9876543210')): scroll_to(field); touch_field(field); keys(words)
    step('loc-details-typed'); scroll_to('^Save'); tap('^Save'); step('loc-saved', 2); see('^Address saved', 'saved message shows'); tap('^Done$'); step('loc-closed', 2); gone('^Save', 'address page closed'); tap('^Delivering to'); step('loc-reopen')
def home():
    nav(['Home', 'CustomerHomeRoot']); step('home-top', 2)
    page(1100); time.sleep(.3); shot('home-white-soon'); time.sleep(4); step('home-white-later'); page(0); step('home-red-again', 4)
def food():
    nav(['Home', 'CustomerHomeRoot']); tap('^Food type'); step('food-type'); tap('Only veg'); step('food-type-picked'); tap('^Filters'); step('food-filter', 2); tap('Under|Rating|4\\+|Veg', need=False, tries=2); edge(); step('food-filter-swipe-back'); tap('Keep editing', need=False, tries=2); step('food-filter-kept'); tap('^Back|Close|Go back', need=False)
    nav(['Home', 'CustomerHomeSearch']); typ('biryani'); step('food-search', 2.5); typ_go(); step('food-search-go', 1.5)
def cart():
    nav(['Home', 'CustomerCart']); step('cart-1'); scroll_to('CRAVES20 applied'); step('cart-coupon-row'); tap('applied\\. You save|coupons? works? on|See coupons'); step('cart-coupons', 2); see('Apply coupon', 'coupon list opens', pop=True)
    tap('^Coupon code'); typ('CRAVES'); step('cart-coupons-keyboard'); typ_go(); time.sleep(1); tap('^Details of'); step('cart-coupon-details')
    tap('^Close$', need=False, last=True); time.sleep(1); step('cart-details-closed'); tap('^Apply PAY60', wait=.2); step('cart-coupon-applied', 2.5); see('^Done$', '"Coupon applied" message is asked for', pop=True); tap('^Done$', need=False); step('cart-after-coupon')
    tap('^Proceed to Checkout'); step('cart-checkout', 3); see('To pay', 'checkout opens'); edge(); step('cart-swipe-back', 2); see('Proceed to Checkout', 'swipe back from Checkout goes to the cart'); gone('^To pay', 'checkout page left')
    nav(['Home', 'CustomerCart']); tap('^Proceed to Checkout'); time.sleep(3); scroll_to('To pay'); step('cart-pay'); tap('^Pay|^Place order', need=False); step('cart-razorpay', 8)
def dish():
    nav(['Home', 'CustomerKitchenProfile', {'kitchenId': k[2]}]); step('dish-kitchen'); nav(['Home', 'CustomerDishDetail', {'menuItemId': d[12]}]); step('dish-sheet'); tap('^Add .* to cart'); step('dish-added', 1.5); see('Replace your cart|Keep cart|View Cart', 'cart question or cart button'); tap('^Replace$', need=False); step('dish-replaced', 2)
    nav(['Home', 'CustomerDishDetail', {'menuItemId': d[11]}]); nav(['Home', 'CustomerCart']); step('dish-then-cart', 2)
    nav(['Home', 'CustomerDishDetail', {'menuItemId': d[13]}]); scroll_to('list'); tap('Add to a list|Save to|list', need=False); step('dish-list'); tap('Report', need=False); step('dish-report')
def orders():
    nav(['Orders', 'CustomerOrderDetail', {'orderId': o[1]}]); scroll_to('Cancel order|Cancel'); tap('^Cancel( this)? order', need=False); step('ord-cancel'); tap('^Keep|^No|^Back', need=False)
    nav(['Orders', 'CustomerOrderDetail', {'orderId': o[7]}]); scroll_to('Download receipt'); tap('Download receipt'); step('ord-receipt', 4); fresh()
    nav(['Orders', 'CustomerOrderDetail', {'orderId': o[6]}]); step('ord-6'); scroll_to('problem|wrong'); tap('Report a problem|problem|wrong'); step('ord-problem', 2); tap('What happened'); typ('The curry was cold'); step('ord-problem-keyboard')
    if scroll_to('photo'): tap('photo'); pick_photo('ord-problem')
def profile():
    nav([P, 'CustomerProfileRoot']); tap('^Group orders'); step('pro-group', 2); tap('Join code|Code from'); typ('ABCD'); step('pro-group-keyboard'); tap('^Close$', need=False); step('pro-group-closed')
    nav([P, 'CustomerProfileRoot']); tap('^Party'); step('pro-party', 2); tap('^Close|^Back', need=False); tap('^Team meals'); step('pro-team', 2); tap('^Close|^Back', need=False)
    nav([P, 'CustomerShareInvitation']); tap('Share|More', last=False); step('pro-share', 3); fresh()
    nav([P, 'CustomerProfileEdit']); tap('Last name'); step('pro-edit-keyboard'); typ('Raox'); edge(); step('pro-swipe-back'); see('Discard changes', 'swipe back from Edit Profile asks first'); tap('Keep editing', need=False); tap('^Back|Go back'); step('pro-discard'); tap('Discard', need=False); step('pro-discarded'); gone('Edit Profile', 'Edit Profile left after Discard'); nav([P, 'CustomerSettingsDeleteAccount']); step('pro-delete'); scroll_to('Delete|Continue'); tap('^Delete|^Continue', last=True, need=False); step('pro-delete-next', 2)
    nav([P, 'CustomerSettings']); scroll_to('Log out'); tap('^Log out'); step('pro-logout'); tap('^Cancel|^Stay', need=False)
def plans():
    S = 'CustomerSettingsSubscription'; nav([P, S, 'MealPlanReview', {'planId': p[1]}]); tap('^Change'); step('plan-date'); tap('^Close|Cancel', need=False); step('plan-date-closed')
    nav([P, S, 'CustomPlanBuilder']); tap('Add meal on Monday'); step('plan-add', 2); nav([P, S, 'MealPlanPayment', {'planId': p[1]}]); scroll_to('^Pay'); tap('^Pay', need=False); step('plan-razorpay', 8)
def side():
    """iPad held sideways: every kind of pop-up."""
    turn('side'); nav(['Home', 'CustomerHomeRoot']); ns = step('side-home', 2); say('  size', ns.get('size'))
    tap('^Delivering to'); step('side-location'); tap('Add (a )?new address'); step('side-address', 2.5); nav(['Home', 'CustomerHomeRoot']); fresh(); nav(['Home', 'CustomerHomeRoot']); tap('^Food type'); step('side-food-type'); tap('Only veg')
    nav(['Home', 'CustomerCart']); step('side-cart'); scroll_to('CRAVES20 applied'); tap('applied\\. You save'); step('side-coupons', 2); tap('^Details of'); step('side-coupon-details'); fresh()
    nav(['Home', 'CustomerDishDetail', {'menuItemId': d[12]}]); step('side-dish', 2); nav(['Orders', 'CustomerOrderDetail', {'orderId': o[7]}]); step('side-order'); nav([P, 'CustomerProfileRoot']); step('side-profile'); turn('up'); step('side-back-up', 2)
def chef_orders():
    nav(['ChefTabs', 'Dashboard']); tap('^Kitchen status'); step('chf-status'); tap('^Close kitchen', need=False); step('chf-status-close'); tap('^Cancel|^Keep', need=False)
    nav(['ChefTabs', 'Orders', 'ChefOrdersNew']); tap('^Accept'); step('chf-accept', 2); tap('^Cancel|Not yet', need=False); tap('^Reject'); step('chf-reject'); tap('Something else|Other', need=False); tap('Note for the customer', need=False); typ('Sorry'); step('chf-reject-keyboard'); tap('^Keep order', need=False)
    nav(['ChefOrderDetail', {'orderId': o[3]}]); tap('^Call customer', need=False); step('chf-call', 2); scroll_to('address in Maps'); tap('address in Maps', need=False); step('chf-maps', 4); launch(); step('chf-back', 3)
def chef_menu():
    nav(['ChefAddMenuItem']); tap('^Add a photo'); step('chm-sheet'); tap('^Choose from gallery'); pick_photo('chm-photo', crop=True); see('Change photo', 'picked photo shows on the dish'); fresh(); nav(['ChefAddMenuItem']); tap('Dish name'); typ('Lemon rice'); step('chm-name-keyboard'); scroll_to('Description|What.s in it'); tap('Description|What.s in it', need=False); step('chm-about-keyboard'); typ('Fresh'); step('chm-typed')
    scroll_to('Price'); tap('Price', need=False); step('chm-price-keyboard'); tap('^Close$|Go back', need=False); step('chm-leave'); tap('Discard|Leave', need=False)
    nav(['ChefEditMenuItem', {'menuItemId': d[1]}]); tap('^Dish options'); step('chm-options'); tap('Delete', need=False); step('chm-delete'); tap('^Cancel|^Keep', need=False); nav(['ChefTabs', 'Menu']); tap('Read dishes from a menu photo'); step('chm-read'); tap('gallery|photo', need=False, tries=2); step('chm-read-2', 4); fresh(); nav([*CP, 'ChefBankAccount']); tap('Change bank account'); tap('^IFSC'); typ('SBIN'); edge(); step('chm-bank-swipe'); see('Discard changes', 'swipe back from Bank account asks first'); tap('^Discard', need=False); step('chm-bank-discarded')
def chef_more():
    nav([*CP, 'ChefEditProfile']); step('cho-edit'); tap('Overall kitchen', need=False); step('cho-photo-sheet'); fresh(); nav([*CP, 'ChefEditProfile']); tap('^Kitchen name'); typ('Asha Kitchen'); edge(); step('cho-swipe-back'); see('Discard|Leave', 'swipe back from Kitchen details asks first'); tap('Keep editing', need=False); scroll_to('^Change$'); tap('^Change$', need=False); step('cho-address', 2.5); fresh()
    nav(['ChefTabs', 'Earnings']); tap('^Withdraw'); step('cho-withdraw'); tap('^Close', need=False); nav([*CP, 'ChefKitchenSchedule']); step('cho-hours'); tap('Monday|^Mon', need=False); step('cho-hours-day'); fresh(); nav(['ChefMealHours']); tap('Breakfast starts'); step('cho-time'); fresh(); nav(['ChefSupportChat']); tap('Type your message|Write your message'); typ('Hello'); step('cho-chat-keyboard'); nav(['ChefTabs', 'Earnings']); scroll_to('Pick dates'); tap('Pick dates', need=False); step('cho-dates')
def onboarding():
    step('onb-1'); W, H = size()
    for n in range(2, 6): down(); step(f'onb-{n}')
    for _ in range(5): up()
    for label in ('Date of birth', 'Video language', 'Continue application|^Start', 'About you|Your details'): 
        if scroll_to(label, 3): tap(label, need=False); step('onb-' + label.split('|')[0].replace(' ', '-').lower(), 1.5); tap('^Cancel|^Close', need=False, tries=2)
def probe():
    """Which finger drag goes back, and whether Apple's number keyboard loses digits."""
    for way in ('1,fast,0.05', '1,slow,0.05', '3,slow,0.1', '0,default,0.01', '8,default,0.1'):
        x, speed, press = way.split(','); nav(['Home', 'CustomerHomeRoot']); nav(['Home', 'CustomerFilterSort']); W, H = size()
        there = find('Refine'); finger(DRAG=f'{x},{round(H / 2)},{round(W * .85)},{round(H / 2)}', SPEED=speed, PRESS=press); time.sleep(1.5)
        say(f"  swipe {way}: page was open {there}, now {'STILL OPEN' if find('Refine') else 'went back'}")
    nav([P, 'CustomerProfileEdit']); touch_field('First name'); keys('9876543210'); step('probe-name-digits')
def probe_phone():
    nav(['Home', 'CustomerHomeRoot']); tap('^Delivering to'); tap('Add (a )?new address|Add address|Search'); time.sleep(2); tap('Set location on the map', need=False); time.sleep(5); W, H = size(); drag(W * .5, H * .5, W * .5 - 90, H * .5 - 70); time.sleep(4); tap('Confirm location', tries=10); time.sleep(2)
    touch_field('house|flat'); keys('Flat 12'); scroll_to('Phone number'); touch_field('Phone number'); keys('9876543210'); step('probe-phone-typed')
    for _ in range(12): keys('DEL')
    step('probe-phone-empty')
    for c in '9876543210': keys(c)
    step('probe-phone-one-by-one')
    scroll_to('Recipient name'); touch_field('Recipient name'); keys('Asha Rao'); scroll_to('^Save'); tap('^Save'); step('probe-saved', 2); see('^Address saved', 'saved message shows'); tap('^Done$'); step('probe-closed', 2)
def probe_signin():
    tap('customer'); tap('^Continue|Continue as', need=False, tries=3); time.sleep(2); touch_field('Phone number'); keys('9000000000'); step('probe-signin-typed')
def probe_cart():
    nav(['Home', 'CustomerCart']); scroll_to('CRAVES20 applied'); tap('applied\\. You save|coupons? works? on|See coupons'); time.sleep(2); tap('^Apply$', last=True, wait=.2); step('probe-coupon', 2.5); tap('^Done$', need=False); step('probe-after-coupon')
    tap('^Proceed to Checkout'); step('probe-checkout', 3); see('To pay', 'checkout opens'); W, H = size(); drag(1, round(H / 2), round(W * .85), round(H / 2)); step('probe-checkout-swiped', 2); see('Proceed to Checkout', 'swipe back from Checkout goes to the cart')
    nav(['Home', 'CustomerCart']); tap('^Proceed to Checkout'); time.sleep(3); step('probe-pay-page'); scroll_to('To pay'); tap('^Pay|^Place order'); step('probe-razorpay', 8)
def probe_chef():
    nav(['ChefAddMenuItem']); tap('^Add a photo'); tap('^Choose from gallery'); time.sleep(5); W, H = size(); step('probe-photos'); touch(W / 6, H * .42); step('probe-photo-picked', 3)
    touch(W - 45, H - 71); step('probe-photo-cropped', 3); see('Change photo', 'picked photo shows on the dish'); fresh()
    for name, path, field, words in (('bank', [*CP, 'ChefBankAccount'], '^IFSC', 'SBIN'), ('kitchen', [*CP, 'ChefEditProfile'], '^Kitchen name', 'Asha Kitchen')):
        for way in ('1,fast,0.05', '1,slow,0.05', '3,slow,0.1'):
            nav(path); tap('Change bank account', need=False, tries=1); tap(field); typ(words); x, speed, press = way.split(','); W, H = size()
            finger(DRAG=f'{x},{round(H / 2)},{round(W * .85)},{round(H / 2)}', SPEED=speed, PRESS=press); step(f'probe-{name}-{x}-{speed}', 1.5); say(f"  {name} swipe {way}: {'ASKS' if find('Discard|Leave') else 'does not ask'}"); fresh()
GROUPS = {'PROBE': [probe, probe_phone, probe_cart], 'PROBESIGNIN': [probe_signin], 'PROBECHEF': [probe_chef], 'NONE': [signin], 'DONE': [signin_done], 'CUSTOMER': [home, location, food, dish, cart, orders, profile, plans], 'CHEF': [chef_orders, chef_menu, chef_more], 'NEWCHEF': [onboarding], 'SIDE': [side]}
if sys.argv[1] not in ('NONE', 'DONE', 'PROBESIGNIN'): ready()
only = sys.argv[2].split(',') if len(sys.argv) > 2 and sys.argv[2] else None
for job in GROUPS[sys.argv[1]]:
    if only and job.__name__ not in only: continue
    say(f'## {job.__name__}'); t = time.time()
    try: job()
    except Exception: say('  SCRIPT ERROR', traceback.format_exc()[-600:])
    say(f'  ({round(time.time() - t)} s)'); launch() if not alive(job.__name__) else None
    if job is not GROUPS[sys.argv[1]][-1]:  # each journey starts from a fresh app, so a stuck pop-up cannot spoil the next one
        fresh()
