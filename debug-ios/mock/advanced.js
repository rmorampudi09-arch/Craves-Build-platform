// New screens of 1.36.58: menu options, batches, taste memory, booked times, smart search, coupons by way to pay,
// office meal, order changes, order problems, party orders, partner offers, receipt e-mail, push.
// Toggles (GET /__qa?name=value): fail=<regex on the route> answers 503, nofeature=<regex> hides features,
// paying=0 company does not pay now, role=MEMBER|MANAGER|NONE, share=<paise>, quoteErr=<CODE>, holdErr=<CODE>,
// picks=1 everything on the cart needs a pick, refuse=<CODE> checkout refuses, party=none (policy not set).
const load = name => { delete require.cache[require.resolve('./' + name)]; return require('./' + name); };
module.exports = ctx => {
  const {ids, iso, err} = ctx;
  const browse = load('browse')(ctx), chef = load('chef')(ctx);
  const base = (mod, method, route) => { const r = mod.find(([m, p]) => m === method && p === route); if (!r) throw new Error('no base ' + route); return r[2]; };
  const worst = () => ctx.scenario === 'worst', empty = () => ctx.scenario === 'empty';
  const W40 = 'Extra slow roasted Guntur chilli podi mix', LONG = 'Please pack the gravy and the rice in different boxes because the lift is out of order and the rider walks up six floors with it. ';
  const NOBREAK = 'Pulihorachintapandukarivepakupachimirapakaya';
  const fill = (t, n) => t.repeat(Math.ceil(n / t.length)).slice(0, n).trim();
  const V = '/api/v1/advanced', D = ids.dish, uid = n => ids.misc(80000 + n);
  const S = () => ctx.state['adv:' + ctx.scenario] ||= {
    options: new Map(), hours: null, batches: null, taste: empty() || worst() ? null : {spice: 'MEDIUM', oil: 'LESS', note: 'Please go easy on salt'}, remembered: null,
    asked: null, cancelled: new Set(), problems: null, chefProblems: null, party: null, partyMade: 0, claims: new Map(), member: undefined, invites: null, members: null, emails: new Map(), company: new Map(), pay: new Map(), next: 1,
  };
  const orderOf = (mod, route, id) => { const o = base(mod, 'GET', route)({params: [id], query: new URLSearchParams()}); return o && !o.__status ? o : null; };
  const customerOrder = id => orderOf(browse, '/api/v1/orders/:id', id), chefOrder = id => orderOf(chef, '/api/v1/chef/orders/:id', id);

  // ---- menu options
  const c = (n, name, rupees = 0, available = true) => ({id: uid(n), name, priceDeltaPaise: rupees * 100, available});
  const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
  const groups = () => worst()
    ? Array.from({length: 10}, (_, g) => ({id: uid(100 + g), name: g % 3 === 1 ? NOBREAK.slice(0, 40) : `${W40.slice(0, 38)} ${g}`.slice(0, 40), minSelect: g === 0 ? 1 : 0, maxSelect: g === 0 ? 1 : 20, choices: Array.from({length: g ? 6 : 20}, (_, i) => c(1000 + g * 30 + i, i % 4 === 2 ? NOBREAK.slice(0, 40) : `${W40.slice(0, 37)} ${i}`, i ? 10000 : 0, i % 5 !== 4))}))
    : [
      {id: uid(1), name: 'Portion', minSelect: 1, maxSelect: 1, choices: [c(11, 'Half'), c(12, 'Full', 120), c(13, 'Family pack', 350, false)]},
      {id: uid(2), name: 'Extras', minSelect: 0, maxSelect: 2, choices: [c(21, 'Onion raita', 30), c(22, 'Boiled egg', 20), c(23, 'Mirchi ka salan', 40)]},
      {id: uid(3), name: 'Spice', minSelect: 1, maxSelect: 1, choices: [c(31, 'Mild'), c(32, 'Medium'), c(33, 'Hot')]},
    ];
  const optionsOf = id => {
    if (S().options.has(id)) return S().options.get(id);
    if (empty()) return null;
    if (id === D(11) || id === D(1)) return {menuItemId: id, groups: groups(), mealPeriods: ['LUNCH', 'DINNER'], version: 3};
    if (id === D(16)) return {menuItemId: id, groups: [], mealPeriods: [ctx.late || 'BREAKFAST'], version: 1};
    if (id === D(14)) return {menuItemId: id, groups: groups().slice(1, 2), mealPeriods: [], version: 1};
    return null;
  };
  const win = (period, startsAt, endsAt, days = DAYS) => ({period, startsAt, endsAt, days});
  const hours = () => ({periods: S().hours || (empty() ? [] : [win('BREAKFAST', '07:30:00', '10:30:00', DAYS.slice(0, 5)), win('LUNCH', '12:00:00', '15:00:00'), win('DINNER', '15:30:00', '23:59:00'), ...(worst() ? [win('SNACKS', '16:00:00', '18:30:00', ['MONDAY', 'WEDNESDAY', 'SUNDAY']), win('LATE_NIGHT', '22:00:00', '02:00:00')] : [])])});
  const extraOf = menuOptions => Object.entries(menuOptions || {}).reduce((sum, [id, picks]) => sum + (optionsOf(id)?.groups || []).flatMap(g => g.choices).filter(x => picks.includes(x.id)).reduce((a, x) => a + x.priceDeltaPaise, 0), 0);

  // ---- batches
  const today = () => ctx.day();
  const batches = () => S().batches ||= empty() ? [] : [
    {id: uid(501), menuItemId: D(12), portions: 12, remaining: 4, orderCutoff: iso(45), readyAt: iso(90), open: true},
    {id: uid(502), menuItemId: D(17), portions: 10, remaining: 0, orderCutoff: iso(45), readyAt: iso(90), open: true},
    {id: uid(503), menuItemId: D(18), portions: 10, remaining: 6, orderCutoff: iso(-45), readyAt: iso(-5), open: false},
    ...Array.from({length: worst() ? 8 : 2}, (_, i) => ({id: uid(510 + i), menuItemId: D(i < 5 ? 1 : 2), portions: worst() ? 1000 : 10, remaining: worst() ? 988 : 3, orderCutoff: iso(30 + i * 10), readyAt: iso(80 + i * 10), open: i !== 1, held: worst() ? 999 : 2, confirmed: worst() ? 1000 : 5, status: i === 1 ? 'CLOSED' : 'OPEN', version: 1, serviceDate: today()})),
  ];

  // ---- order changes
  const change = (n, order, by, status, lines, extra = {}) => ({id: uid(n), orderId: order.id, proposedBy: by, status, foodDeltaPaise: 0, note: null, answerNote: null, expired: false, expiresAt: iso(9), version: 1, createdAt: iso(-3), changes: lines, ...extra});
  const lineOf = (item, kind, more = {}) => ({orderItemId: item.id, kind, itemName: item.itemName, quantityBefore: item.quantity, quantityAfter: item.quantity, substituteName: null, note: null, ...more});
  const asked = () => S().asked ||= (() => {
    if (empty()) return [];
    const o2 = customerOrder(ids.order(2)), o3 = customerOrder(ids.order(3)), k3 = chefOrder(ids.order(3)), k4 = chefOrder(ids.order(4)), note = worst() ? fill(LONG, 300) : 'We ran out of paneer this evening, sorry.';
    const all = [];
    if (o2) all.push(change(601, o2, 'CHEF', 'PROPOSED', worst() ? o2.items.map(i => lineOf(i, 'REPLACE', {substituteName: `${W40} ${NOBREAK}`, note: fill(LONG, 200)})) : [lineOf(o2.items[0], 'REPLACE', {substituteName: 'Paneer Chettinad'}), lineOf(o2.items[1], 'REDUCE', {quantityAfter: 1})], {foodDeltaPaise: worst() ? -12345678 : -5500, note}));
    if (o3) all.push(change(602, o3, 'CUSTOMER', 'PROPOSED', [lineOf(o3.items[0], 'REDUCE', {quantityAfter: 1})], {foodDeltaPaise: -9900}), change(603, o3, 'CUSTOMER', 'DECLINED', [lineOf(o3.items[0], 'ADJUST', {note: worst() ? fill(LONG, 200) : 'Less spicy please'})], {answerNote: worst() ? fill(LONG, 300) : 'Already cooked', createdAt: iso(-20)}));
    if (k3) all.push(change(604, k3, 'CUSTOMER', 'PROPOSED', worst() ? k3.items.map(i => lineOf(i, 'ADJUST', {note: fill(LONG, 200)})) : [lineOf(k3.items[0], 'REDUCE', {quantityAfter: 1}), lineOf(k3.items[1], 'ADJUST', {note: 'No curry leaves'})], {foodDeltaPaise: -9900, note: worst() ? fill(LONG, 300) : 'One guest is not coming.'}));
    if (k4) all.push(change(605, k4, 'CHEF', 'PROPOSED', [lineOf(k4.items[0], 'REMOVE')], {foodDeltaPaise: -24900}));
    return all.map(x => ({...x, view: x === all[all.length - 1] || x.id === uid(604) ? 'CHEF' : 'CUSTOMER'}));
  })();
  const answer = status => ({params: [id], body}) => { const x = asked().find(a => a.id === id); if (!x) return err(404, 'AMENDMENT_NOT_FOUND', 'Gone.'); if (x.status !== 'PROPOSED') return err(409, 'AMENDMENT_CLOSED', 'This change was already answered.'); Object.assign(x, {status, version: x.version + 1}); return x; };
  const ask = (by, find) => ({params: [id], body}) => {
    const o = find(id); if (!o) return err(404, 'ORDER_NOT_FOUND', 'Gone.');
    const x = change(700 + S().next++, o, by, 'PROPOSED', body.changes.map(w => { const item = o.items.find(i => i.id === w.orderItemId); return lineOf(item, w.kind, {quantityAfter: w.kind === 'REMOVE' ? 0 : w.quantity ?? item.quantity, substituteName: w.substituteMenuItemId ? 'Another dish' : null, note: w.note ?? null}); }), {note: body.note ?? null, foodDeltaPaise: -5000});
    x.view = by; asked().push(x); return x;
  };
  const askedOf = view => ({params: [id]}) => asked().filter(x => x.orderId === id && x.view === view);

  // ---- problems
  const problem = (n, orderId, status, extra = {}) => ({id: uid(n), orderId, category: 'MISSING_ITEMS', description: worst() ? fill(LONG, 1000) : 'The raita was not in the bag.', chefStatement: null, status, refundPaise: null, decisionNote: null, createdAt: iso(-300), ...extra});
  const problems = () => S().problems ||= empty() ? [] : [problem(801, ids.order(7), 'OPEN', worst() ? {chefStatement: fill(LONG, 1000)} : {}), problem(802, ids.order(16), 'RESOLVED', {refundPaise: worst() ? 123456789 : 4500, decisionNote: worst() ? fill(LONG, 500) : 'We sent back the price of the raita.', chefStatement: 'I packed it, maybe it fell out.'}), problem(803, ids.order(8), 'REJECTED', {category: 'QUALITY', decisionNote: 'The photo shows the full order.'})];
  const chefProblems = () => S().chefProblems ||= empty() ? [] : [problem(811, ids.order(7), 'OPEN'), problem(812, ids.order(8), 'RESOLVED', {chefStatement: 'I packed it.', decisionNote: 'Money was sent back.', refundPaise: 4500})];

  // ---- party orders
  const pline = (n, quantity, list, unit = null) => ({menuItemId: D(n), name: worst() ? `${NOBREAK} ${W40}` : ['', 'Chicken Dum Biryani', 'Paneer Butter Masala'][n % 10] || 'Dish', quantity, listPricePaise: list, unitPricePaise: unit});
  const party = (n, status, extra = {}) => {
    const priced = ['QUOTED', 'ACCEPTED'].includes(status);
    const lines = worst() ? Array.from({length: 30}, (_, i) => pline(11 + (i % 10), 1000, 9999999, priced ? 9999999 : null)) : [pline(11, 40, 29900, priced ? 25000 : null), pline(12, 30, 5900, priced ? 5500 : null)];
    const total = priced ? lines.reduce((s, l) => s + l.quantity * l.unitPricePaise, 0) : null;
    return {id: uid(n), kitchenId: ids.kitchen(2), eventAt: iso(60 * 24 * 5), guests: worst() ? 10000 : 45, notes: worst() ? fill(LONG, 500) : 'House warming. Please pack in big trays.', lines, status, expired: false, totalPaise: total, depositPaise: total === null ? null : Math.round(total * .25), depositPercent: priced ? 25 : null, quoteValidUntil: priced ? iso(60 * 30) : null, quoteNote: priced ? (worst() ? fill(LONG, 300) : 'Raita and salan come with it.') : null, declineReason: null, version: 1, createdAt: iso(-60 * 20), orderId: null, ...extra};
  };
  const parties = () => S().party ||= empty() ? [] : [party(901, 'REQUESTED'), party(902, 'QUOTED'), party(903, 'ACCEPTED'), party(904, 'ACCEPTED', {orderId: ids.order(2)}), party(905, 'DECLINED', {declineReason: worst() ? fill(LONG, 300) : 'We are away that weekend.'}), party(906, 'CANCELLED'), party(907, 'QUOTED', {expired: true}), party(908, 'REQUESTED', {eventAt: iso(-60)}),
    ...(worst() ? Array.from({length: 20}, (_, i) => party(920 + i, 'REQUESTED')) : [])];
  const withParty = run => req => { const p = parties().find(x => x.id === req.params[0]); return p ? run(p, req) : err(404, 'BULK_ORDER_NOT_FOUND', 'Gone.'); };
  const bump = (p, more) => Object.assign(p, more, {version: p.version + 1});

  // ---- company
  const COMPANY = () => worst() ? 'Sri Venkateswara Lakshmi Narasimha Software Technologies and Consulting Private Limited' : 'Acme Labs';
  const allowance = () => ({sharePercent: 50, maxPerMealPaise: worst() ? 9999999 : 15000, mealDays: worst() ? ['MONDAY', 'WEDNESDAY', 'FRIDAY', 'SATURDAY'] : DAYS.slice(0, 5), windowStart: '12:00:00', windowEnd: '23:30:00'});
  const member = () => { const s = S(); if (s.member === undefined) s.member = empty() || ctx.role === 'NONE' ? null : true; const role = ctx.role || 'MANAGER';
    return s.member ? {companyName: COMPANY(), role, allowance: ctx.terms === '0' ? null : allowance(), payingNow: ctx.paying !== '0', mealsLeftToday: ctx.meals ? Number(ctx.meals) : 1, monthLeftPaise: worst() ? 99999999 : 225000} : err(404, 'NOT_IN_A_COMPANY', 'No company.'); };
  const invite = (n, extra = {}) => ({id: uid(n), code: null, maxUses: 10, uses: 3, expiresAt: iso(60 * 24 * 5), revoked: false, ...extra});
  const people = () => S().members ||= Array.from({length: worst() ? 60 : 4}, (_, i) => ({personId: uid(1200 + i), displayName: worst() ? `Venkata Satyanarayana Lakshmi Narasimha Chakravarthy ${i}`.slice(0, 60) : ['Asha Rao', 'Vikram Shetty', 'Meera Nair', 'John Paul'][i], role: i ? 'MEMBER' : 'MANAGER'}));

  // ---- search
  const found = n => { const r = base(browse, 'GET', '/api/v1/discovery/menu-items')({query: new URLSearchParams(`radiusMeters=10000&size=${n}&latitude=17.49&longitude=78.39`)}); return r.menuItems.map(d => ({menuItemId: d.id, kitchenId: d.kitchenId, itemName: d.itemName, kitchenName: d.kitchenDisplayName || d.kitchenName, foodType: d.foodType, imageUrl: null, pricePaise: Math.round(d.price * 100), distanceMeters: d.distanceMeters})); };

  // ---- coupons for some ways to pay, office part
  const offers = ({body}) => {
    const out = base(browse, 'POST', `${V}/promotions/cart-offers`)({body});
    if (!out.offers.length) return out;
    const like = out.offers.find(o => o.offer.code === 'WELCOME50') || out.offers[0], method = body.payment?.method;
    const make = (n, code, title, ways) => { const ok = ways.includes(method); return {...like, state: ok ? 'APPLICABLE' : 'LOCKED', lockedReason: ok ? null : method ? 'PROMO_NOT_FOR_THIS_PAYMENT' : 'PROMO_PAYMENT_NEEDED', addMorePaise: '0', discountPaise: ok ? '6000' : '0', offer: {...like.offer, id: uid(1300 + n), code, title, paymentMethods: ways, flatPaise: 6000, minOrderPaise: 0}}; };
    out.offers.unshift(make(1, 'PAY60', worst() ? like.offer.title : '₹60 off with UPI or card', ['UPI', 'CARD', 'NETBANKING', 'WALLET'].slice(0, worst() ? 4 : 2)), make(2, 'ONLYUPI', '₹60 off with UPI', ['UPI']));
    return out;
  };
  const checkouts = () => { base(browse, 'GET', '/api/v1/cart')({}); return ctx.state['browse:' + ctx.scenario].checkouts; };
  const newCheckout = req => {
    const {body} = req;
    if (ctx.refuse) { const code = ctx.refuse; ctx.refuse = ''; return err(422, code, 'Refused by the QA server.'); }
    const ways = {PAY60: 1, ONLYUPI: 1}[body.promotion?.code];
    const out = base(browse, 'POST', '/api/v1/checkout/operations/:id')(ways ? {...req, body: {...body, promotion: undefined}} : req);
    if (out.__status) return out;
    const made = checkouts().get(out.checkoutId);
    if (!made.seen) { made.seen = true; made.food += extraOf(body.menuOptions); if (ways) { made.discount = 6000; S().pay.set(made.id, body.promotion.paymentMethod); } if (body.companyCharge) { S().company.set(made.id, body.companyCharge.kind === 'MEAL' ? 12000 : 45000); made.discount = S().company.get(made.id); } made.sent = body; }
    return out;
  };
  const promo = req => { const id = req.params[0]; if (S().company.has(id)) return {state: 'NONE', discountPaise: null}; const out = base(browse, 'GET', '/api/v1/checkout/:id/promotion')(req); return S().pay.has(id) ? {...out, paymentMethod: S().pay.get(id)} : out; };

  // ---- orders with what they were ordered with
  const chosen = () => worst() ? Array.from({length: 12}, (_, i) => ({group: i % 2 ? W40 : NOBREAK.slice(0, 40), choice: `${W40.slice(0, 36)} ${i}`})) : [{group: 'Portion', choice: 'Full'}, {group: 'Extras', choice: 'Onion raita'}, {group: 'Extras', choice: 'Mirchi ka salan'}, {group: 'Spice', choice: 'Hot'}];
  const dress = o => o && !o.__status && o.items && !empty() ? {...o, status: S().cancelled.has(o.id) ? 'REFUND_PENDING' : o.status, chefNote: worst() ? fill(LONG, 200) : 'Less salt please, for my father.', items: o.items.map((x, i) => i ? x : {...x, chosenOptions: chosen()})} : o;
  const dressAll = (mod, route, pick) => ['GET', route, req => { const out = base(mod, 'GET', route)(req); if (out?.__status) return out; return pick(out); }];

  const M = `${V}/menu-options`, K = `${V}/kitchen-capacity`, T = `${V}/taste-memory`, A = `${V}/order-amendments`, TR = `${V}/trust`, B = `${V}/bulk-orders`, P = `${V}/partner-offers`, C = `${V}/corporate-meals`;
  const NEW = ['menu-options', 'taste-memory', 'semantic-search', 'ai-search', 'order-amendments', 'partner-offers', 'bulk-orders', 'corporate-meals'];
  const routes = [
    ['GET', `${V}/features`, () => [...base(browse, 'GET', `${V}/features`)({}), ...NEW.map(id => ({id, enabled: true, available: true}))].filter(f => !ctx.nofeature || !new RegExp(ctx.nofeature).test(f.id))],
    ['GET', `${M}/menu-items/:id`, ({params: [id]}) => optionsOf(id) || err(404, 'MENU_OPTIONS_NOT_FOUND', 'None.')],
    ['POST', `${M}/menu-items/lookup`, ({body}) => body.menuItemIds.map(optionsOf).filter(Boolean)],
    ['GET', `${M}/kitchens/:id/meal-periods`, hours],
    ['POST', `${M}/quote`, ({body}) => ({unitPricePaise: 29900 + extraOf({[body.menuItemId]: body.choiceIds}), totalPaise: body.quantity * (29900 + extraOf({[body.menuItemId]: body.choiceIds}))})],
    ['GET', `${M}/chef/menu-items/:id`, ({params: [id]}) => optionsOf(id) || {menuItemId: id, groups: [], mealPeriods: [], version: 0}],
    ['PUT', `${M}/chef/menu-items/:id`, ({params: [id], body, headers}) => { const v = optionsOf(id)?.version || 0; if (String(v) !== headers['if-match']) return err(409, 'VERSION_MISMATCH', 'Changed elsewhere.'); const next = {menuItemId: id, version: v + 1, mealPeriods: body.mealPeriods, groups: body.groups.map(g => ({...g, id: g.id || uid(5000 + S().next++), choices: g.choices.map(x => ({...x, id: x.id || uid(5000 + S().next++)}))}))}; S().options.set(id, next); return next; }],
    ['GET', `${M}/chef/meal-periods`, hours],
    ['PUT', `${M}/chef/meal-periods`, ({body}) => { S().hours = body.periods; return hours(); }],

    ['GET', `${K}/menu-items/:id/batches`, ({params: [id]}) => batches().filter(b => b.menuItemId === id)],
    ['POST', `${K}/batches/:id/holds`, () => ctx.holdErr ? err(409, ctx.holdErr, 'Not enough.') : ({id: uid(6000 + S().next++)})],
    ['DELETE', `${K}/holds/:id`, () => null],
    ['GET', `${K}/chef/batches`, () => batches().filter(b => b.status)],
    ['POST', `${K}/chef/batches`, ({body}) => { const b = {id: uid(520 + S().next++), ...body, remaining: body.portions, held: 0, confirmed: 0, status: 'OPEN', open: true, version: 1}; batches().push(b); return b; }],
    ['PUT', `${K}/chef/batches/:id`, ({params: [id], body}) => { const b = batches().find(x => x.id === id); Object.assign(b, body, {open: body.status === 'OPEN', version: b.version + 1}); return b; }],

    ['GET', `${T}/profile`, () => S().taste || {spice: worst() ? 'SPICY' : null, oil: null, note: worst() ? fill(LONG, 200) : null}],
    ['PUT', `${T}/profile`, ({body}) => (S().taste = body)],
    ['GET', `${T}/menu-items`, () => ({items: S().remembered ||= empty() ? [] : (worst() ? [11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28] : [11, 14]).map(n => ({menuItemId: D(n), choiceIds: (optionsOf(D(n))?.groups || []).slice(0, 3).map(g => g.choices[0].id)})), nextCursor: null})],
    ['POST', `${T}/menu-items/lookup`, ({body}) => (S().remembered || []).filter(r => body.menuItemIds.includes(r.menuItemId))],
    ['PUT', `${T}/menu-items/:id`, ({params: [id], body}) => { S().remembered = [...(S().remembered || []).filter(r => r.menuItemId !== id), {menuItemId: id, choiceIds: body.choiceIds}]; return null; }],
    ['DELETE', `${T}/menu-items/:id`, ({params: [id]}) => { S().remembered = (S().remembered || []).filter(r => r.menuItemId !== id); return null; }],

    ['GET', '/api/v1/checkouts/:id/schedule/capability', ({params: [checkoutId]}) => ctx.sched === '0' || empty() ? {checkoutId, supported: false, effectiveMinLeadMinutes: null, effectiveMaxHorizonMinutes: null, paymentGate: null, blockers: ['KITCHEN_NOT_ENABLED']} : {checkoutId, supported: true, effectiveMinLeadMinutes: 120, effectiveMaxHorizonMinutes: worst() ? 43200 : 10080, paymentGate: 'PAYMENT_BEFORE_CHEF_CONFIRMATION', blockers: []}],

    ['GET', `${V}/semantic-search/dishes`, ({query}) => ({plan: {matchedPhrases: worst() ? [fill(LONG, 80), NOBREAK, 'no onion garlic', 'under 200 rupees', 'high protein', 'ready in 20 minutes'] : ['spicy', 'under ₹300']}, dishes: empty() ? [] : found(worst() ? 30 : 4)})],
    ['POST', `${V}/ai-search/dishes`, ({body}) => ctx.ai ? err(ctx.ai === '429' ? 429 : 503, ctx.ai === '429' ? 'AI_SEARCH_RATE_LIMITED' : ctx.ai, 'No.') : ({reply: worst() ? fill(LONG, 900) : empty() ? '' : 'These are light and not too spicy. Curd rice is the mildest.', plan: null, dishes: empty() ? [] : found(worst() ? 12 : 3)})],

    ['POST', `${V}/promotions/cart-offers`, offers],
    ['POST', '/api/v1/checkout/operations/:id', newCheckout],
    ['GET', '/api/v1/checkout/:id/promotion', promo],
    ['GET', '/api/v1/checkout/:id/company-share', ({params: [id]}) => S().company.has(id) ? {state: 'RESERVED', companySharePaise: String(S().company.get(id))} : {state: 'NONE', companySharePaise: null}],

    dressAll(browse, '/api/v1/orders', list => list.map(dress)),
    dressAll(browse, '/api/v1/orders/page', page => ({...page, orders: page.orders.map(dress)})),
    ['GET', `/api/v1/orders/:id/changes`, ({params: [id]}) => { const o = customerOrder(id); return !o ? err(404, 'ORDER_NOT_FOUND', 'Gone.') : {canCancel: !S().cancelled.has(id) && ['PAID', 'CHEF_ACCEPTANCE_PENDING'].includes(o.status), cancelUntil: o.status === 'PAID' ? iso(4) : null, changes: id === ids.order(3) && !empty() ? [{id: uid(621), kind: 'ORDER_CHANGED', refundAmount: worst() ? 1234567.5 : 99, refundStatus: 'REFUND_PENDING'}] : id === ids.order(16) && !empty() ? [{id: uid(622), kind: 'DISPUTE_RESOLVED', refundAmount: 45, refundStatus: 'REFUNDED'}, {id: uid(623), kind: 'ORDER_CHANGED', refundAmount: null, refundStatus: 'REFUND_FAILED'}] : []}; }],
    ['POST', `/api/v1/orders/:id/cancel`, ({params: [id]}) => { if (ctx.cancelErr) return err(409, 'ORDER_ALREADY_ACCEPTED', 'The chef has just accepted this order, so it can no longer be cancelled.'); S().cancelled.add(id); return customerOrder(id); }],
    dressAll(browse, '/api/v1/orders/:id', dress),
    dressAll(chef, '/api/v1/chef/orders', list => list.map(dress)),
    dressAll(chef, '/api/v1/chef/orders/page', page => ({...page, orders: page.orders.map(dress)})),
    dressAll(chef, '/api/v1/chef/orders/:id', dress),

    ['GET', `${A}/chef/orders/:id`, askedOf('CHEF')], ['POST', `${A}/chef/orders/:id`, ask('CHEF', chefOrder)],
    ['GET', `${A}/orders/:id`, askedOf('CUSTOMER')], ['POST', `${A}/orders/:id`, ask('CUSTOMER', customerOrder)],
    ...['', '/chef'].flatMap(w => [['POST', `${A}${w}/:id/accept`, answer('ACCEPTED')], ['POST', `${A}${w}/:id/decline`, answer('DECLINED')], ['POST', `${A}${w}/:id/withdraw`, answer('WITHDRAWN')]]),

    ['GET', `${TR}/disputes/policy`, () => ctx.window === '0' ? err(404, 'DISPUTE_POLICY_NOT_SET', 'No.') : {windowHours: 72}],
    ['GET', `${TR}/disputes/mine`, problems],
    ['POST', `${TR}/disputes`, ({body}) => { if (ctx.reportErr) return err(409, ctx.reportErr, 'No.'); const p = problem(850 + S().next++, body.orderId, 'OPEN', {...body, createdAt: iso(0)}); problems().push(p); return p; }],
    ['POST', `${TR}/disputes/:id/withdraw`, ({params: [id]}) => Object.assign(problems().find(p => p.id === id), {status: 'WITHDRAWN'})],
    ['GET', `${TR}/chef/disputes`, chefProblems],
    ['POST', `${TR}/chef/disputes/:id/statement`, ({params: [id], body}) => Object.assign(chefProblems().find(p => p.id === id), {chefStatement: body.statement})],

    ['GET', `${B}/policy`, () => ctx.party === 'none' ? err(404, 'BULK_POLICY_NOT_SET', 'No.') : {minPortions: 20, minLeadHours: 48, maxDaysAhead: 60, depositPercent: 25}],
    ['GET', `${B}/mine`, parties],
    ['POST', B, ({body}) => { const p = party(960 + S().next++, 'REQUESTED', {eventAt: body.eventAt, guests: body.guests ?? null, notes: body.notes ?? null, createdAt: iso(0), kitchenId: body.kitchenId, lines: body.items.map(i => ({...pline(11, i.quantity, 29900), menuItemId: i.menuItemId}))}); parties().unshift(p); return p; }],
    ['POST', `${B}/chef/requests/:id/quote`, withParty((p, {body}) => bump(p, {status: 'QUOTED', lines: p.lines.map((l, i) => ({...l, unitPricePaise: (body.lines.find(x => x.menuItemId === l.menuItemId) || body.lines[i]).unitPricePaise})), quoteValidUntil: body.validUntil, quoteNote: body.note ?? null, depositPercent: 25}) && Object.assign(p, {totalPaise: p.lines.reduce((s, l) => s + l.quantity * l.unitPricePaise, 0)}))],
    ['POST', `${B}/chef/requests/:id/decline`, withParty((p, {body}) => bump(p, {status: 'DECLINED', declineReason: body.reason}))],
    ['GET', `${B}/chef/requests`, parties],
    ['POST', `${B}/:id/accept`, withParty(p => ctx.partyErr ? err(409, ctx.partyErr, 'No.') : bump(p, {status: 'ACCEPTED'}))],
    ['POST', `${B}/:id/cancel`, withParty(p => bump(p, {status: 'CANCELLED'}))],
    ['POST', '/api/v1/checkout/party-orders/:id', withParty((p, {body}) => { if (ctx.partyErr) return err(409, ctx.partyErr, 'No.'); const id = ids.misc(2900 + S().next++); checkouts().set(id, {id, orderId: ids.order(14), status: 'PAYMENT_PENDING', addressId: body.deliveryAddressId, food: p.totalPaise, tax: 0, platform: 0, delivery: 0, discount: 0, lines: [[11, 40]], createdAt: iso(0)}); return base(browse, 'GET', '/api/v1/checkout/:id')({params: [id]}); })],

    ['GET', `${P}/orders/:id`, () => empty() ? [] : Array.from({length: worst() ? 6 : 2}, (_, i) => ({id: uid(1000 + i), partnerName: worst() ? COMPANY() : ['FitLife Gym', 'BookNest'][i], title: worst() ? `${fill(LONG, 90)} ${NOBREAK}` : ['1 month free', '₹200 off a book order'][i], description: worst() ? fill(LONG, 400) : 'For new members in Hyderabad.', terms: worst() ? fill(LONG, 700) : 'One use for each person. Ends with the month.', endsAt: iso(60 * 24 * 9), hasCode: i % 2 === 0, claimed: S().claims.has(uid(1000 + i))}))],
    ['GET', `${P}/claims`, () => [...S().claims.values()]],
    ['POST', `${P}/orders/:id/claims`, ({body}) => { const x = {offerId: body.offerId, code: body.offerId === uid(1001) ? null : worst() ? fill('CRAVESFITLIFEHYDERABAD2026', 64) : 'CRAVES-7KQ2', linkUrl: 'https://example.com/offer'}; S().claims.set(body.offerId, x); return x; }],

    ['GET', `${C}/me`, member],
    ['DELETE', `${C}/me`, () => { S().member = null; return null; }],
    ['POST', `${C}/join`, ({body}) => { if (/^x/.test(body.code)) return err(404, 'INVITE_NOT_VALID', 'No.'); S().member = true; ctx.role ||= 'MEMBER'; return member(); }],
    ['POST', `${C}/quote`, ({body}) => ctx.quoteErr ? err(409, ctx.quoteErr, 'No.') : ({companySharePaise: ctx.share ? Number(ctx.share) : body.kind === 'TEAM_MEAL' ? 45000 : 12000})],
    ['GET', `${C}/manager/company`, () => ({seatLimit: worst() ? 10000 : 25, members: people().length, month: today().slice(0, 7)})],
    ['GET', `${C}/manager/invites`, () => S().invites ||= [invite(1100), invite(1101, {uses: 10}), invite(1102, {revoked: true}), ...(worst() ? Array.from({length: 12}, (_, i) => invite(1110 + i, {maxUses: 1000, uses: 999})) : [])]],
    ['POST', `${C}/manager/invites`, ({body}) => { const x = invite(1150 + S().next++, {maxUses: body.maxUses, uses: 0, expiresAt: iso(1440 * body.expiresInDays)}); (S().invites ||= []).unshift(x); return {...x, code: 'aB3'.repeat(14) + 'Z'}; }],
    ['DELETE', `${C}/manager/invites/:id`, ({params: [id]}) => { const x = S().invites.find(i => i.id === id); x.revoked = true; return null; }],
    ['GET', `${C}/manager/members`, ({query}) => { const at = Number(query.get('cursor') || 0); return {items: people().slice(at, at + 25), nextCursor: at + 25 < people().length ? String(at + 25) : null}; }],
    ['DELETE', `${C}/manager/members/:id`, ({params: [id]}) => { S().members = people().filter(p => p.personId !== id); return null; }],
    ['GET', `${C}/manager/statement`, ({query}) => ({month: query.get('month'), dueDate: ctx.terms === '0' ? null : `${query.get('month')}-28`, meals: worst() ? 99999 : 42, teamMeals: worst() ? 9999 : 3, subtotalPaise: worst() ? 9999999999 : 1254000, companySharePaise: worst() ? 9999999999 : 627000, people: ctx.month === 'empty' ? [] : people().slice(0, 40).map((p, i) => ({personId: p.personId, displayName: i === 3 ? null : p.displayName, meals: worst() ? 9999 : 12 - i, teamMeals: i ? 0 : 3, companySharePaise: worst() ? 999999999 : 180000 - i * 20000}))})],

    ['POST', '/api/v1/documents/:id/email', ({params: [id]}) => { const e = {id: uid(1400 + S().next++), status: 'QUEUED', errorCode: null, at: Date.now()}; S().emails.set(id, [e]); return e; }],
    ['GET', '/api/v1/documents/:id/emails', ({params: [id]}) => (S().emails.get(id) || []).map(e => Date.now() - e.at < 2500 ? e : ctx.mail === 'unverified' ? {...e, status: 'FAILED', errorCode: 'VERIFIED_EMAIL_REQUIRED'} : ctx.mail === 'failed' ? {...e, status: 'FAILED', errorCode: 'X'} : {...e, status: 'ACCEPTED'})],
    ['POST', '/api/v1/notifications/devices', () => ({id: uid(1500)})],
  ];
  return routes.map(([m, p, run]) => [m, p, req => ctx.fail && new RegExp(ctx.fail).test(p) ? err(503, 'SERVICE_UNAVAILABLE', 'Service unavailable') : run(req)]);
};
