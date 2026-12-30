// Chef side of the fake API. State is built once per scenario; /__qa?reset=1 rebuilds it.
// Dish labels, food facts, busy time and catalog availability live in browse.js; plan-requests/config in account.js.
// Toggles (set with /__qa?name=value; add reset=1 when the state was already changed by hand):
//   chefStatus = NOT_SUBMITTED | PENDING | APPROVED | REJECTED     draft=1 (NOT_SUBMITTED with every section filled)
//   review     = UNDER_REVIEW | MORE_INFORMATION_REQUIRED          (only while chefStatus=PENDING)
//   bank       = none | upi | any ChefBankState, e.g. NAME_MISMATCH, VALIDATING
//   balance    = hold | used | paused | zero                       withdraw button states
//   timer      = hold (new orders never expire) | last (30 s last chance, never expires)
//   kitchen    = none | SUSPENDED | INACTIVE | DRAFT               avatar=none (profile picture gate)
//   hours      = closed (outside opening hours)                    fssai = missing | pending | verified
const fs = require('fs');
const path = require('path');

module.exports = ctx => {
  const {ids, iso, day, img, err} = ctx;
  const worst = () => ctx.scenario === 'worst';
  const empty = () => ctx.scenario === 'empty';
  const own = ids.kitchen(1);
  const uid = (p, n) => `${p}${((n * 7919) % 0xfffffff).toString(16).padStart(7, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const oid = n => (n <= 10 ? ids.order(n) : uid('6', n)); // distinct first 8 characters: the app shows them as the order number
  const rupees = p => p / 100;
  const dec = p => `${p < 0 ? '-' : ''}${Math.floor(Math.abs(p) / 100)}.${String(Math.abs(p) % 100).padStart(2, '0')}`;
  const now = () => Date.now();
  const at = ms => new Date(ms).toISOString();
  const fill = (text, max) => text.repeat(Math.ceil(max / text.length)).slice(0, max).trim();
  const name = () => (ctx.nameOf ? ctx.nameOf() : ['Asha', 'Rao']);
  const LONG = 'Pesarattupappucharukarivepakukothimeera'; // one unbroken word
  const missing = what => err(404, `${what}_NOT_FOUND`, 'Not found.');
  const field = (raw, key) => (new RegExp(`name="${key}"\\r\\n(?:[^\\r\\n]+\\r\\n)*\\r\\n([^\\r\\n]*)`).exec(raw.toString('latin1')) || [])[1];
  const pageOf = (rows, query, fallback) => {
    const start = Number(query.get('cursor') || 0);
    const limit = Number(query.get('limit') || fallback);
    const more = start + limit < rows.length;
    return {rows: rows.slice(start, start + limit), nextCursor: more ? String(start + limit) : null, hasMore: more};
  };

  // ---------------------------------------------------------------- dishes
  // name, category, food, price (rupees), minutes, status, available, photos
  const DISHES = [
    ['Chicken Dum Biryani', 'Biryani', 'NON_VEG', 249, 40, 'ACTIVE', true, ['biriyani.jpg', 'rice.jpg', 'all.jpg']],
    ['Paneer Butter Masala', 'Curry', 'VEG', 199, 25, 'ACTIVE', true, ['curry.jpg']],
    ['Masala Dosa', 'Tiffin', 'VEG', 79.5, 15, 'ACTIVE', true, ['tiffin.jpg']],
    ['Egg Curry', 'Curry', 'EGG', 129, 20, 'ACTIVE', true, ['curry.jpg']],
    ['Curd Rice', 'Rice', 'VEG', 89, 10, 'ACTIVE', true, []], // no photo
    ['Mutton Biryani', 'Biryani', 'NON_VEG', 349, 55, 'ACTIVE', false, ['biriyani.jpg']], // sold out
    ['Butter Chapati (3 pcs)', 'Roti & Chapati', 'VEG', 60, 12, 'ACTIVE', true, ['roti-chapati.jpg']],
    ['Gulab Jamun', 'Sweet Item', 'VEG', 69, null, 'ACTIVE', true, ['sweet-item.jpg']],
    ['Mirchi Bajji', 'Snakes', 'VEG', 49, 15, 'INACTIVE', false, ['snakes.jpg']], // hidden
    ['Egg Fried Rice', 'Fast Food', 'EGG', 149, 18, 'DRAFT', false, ['fast-food.jpg']],
  ];
  const WORST_NAMES = [
    'Hyderabadi Special Chicken Dum Biryani with Raita and Salan', LONG.slice(0, 39) + 'Undivided Curry Pot',
    'Ghee Roast Masala Dosa, Sambar, Coconut & Tomato Chutney Set', 'Andhra Style Boiled Egg Curry with Extra Gravy, Family Pack',
    'Creamy Pomegranate Curd Rice with Tempering & Mango Pickle', 'Slow Cooked Lucknowi Mutton Biryani (Serves Four to Five)',
    'Butter Chapati Pack of Twelve with Mixed Vegetable Kurma', 'Warm Gulab Jamun with Rabri, Pistachio & Saffron Topping',
    'Cut Mirchi Bajji Stuffed with Onion, Lemon and Peanut Mix', 'Schezwan Egg Fried Rice with Manchurian Gravy Combo Box',
  ];
  const image = (dishId, n, file, i) => ({
    id: ids.image(n), menuItemId: dishId, blobContainer: 'menu', blobName: file, contentType: 'image/jpeg',
    fileSizeBytes: 48213, publicUrl: img(file), sortOrder: i, primary: i === 0, createdAt: iso(-60 * 24 * 40),
  });
  const buildDishes = () =>
    empty() ? [] : DISHES.map(([title, category, foodType, price, minutes, status, available, photos], i) => ({
      id: ids.dish(i + 1), kitchenId: own, itemName: worst() ? WORST_NAMES[i] : title,
      description: worst()
        ? fill(`Cooked fresh in small batches with ${LONG}, slow roasted spices and cold pressed groundnut oil. `, 1000)
        : i === 7 ? null : `Home-style ${title.toLowerCase()}, cooked fresh after you order.`,
      category, foodType, price: worst() ? (i === 0 ? 12345.5 : price * 12 + 0.95) : price, currency: 'INR',
      servesCount: i === 7 ? null : worst() ? 12 : 1 + (i % 2), preparationTimeMinutes: worst() && minutes ? minutes + 180 : minutes,
      spiceLevel: ['SPICY', 'MEDIUM', 'MEDIUM', 'SPICY', null, 'SPICY', null, null, 'MILD', 'MEDIUM'][i],
      unitPackageWeightGrams: i === 9 ? null : 350 + i * 50, thermoboxRequired: i === 9 ? null : i < 2, available, status,
      images: photos.map((file, k) => image(ids.dish(i + 1), (i + 1) * 100 + k, file, k)),
      createdAt: iso(-60 * 24 * (50 - i)), updatedAt: iso(-60 * 24 * (12 - i)),
    }));

  // ---------------------------------------------------------------- orders
  const PEOPLE = ['Priya Sharma', 'Ravi Teja', 'Fatima Begum', 'John Mathew', 'Lakshmi Devi', 'Arjun Reddy', 'Sneha Patil', 'Kiran Kumar'];
  const AREAS = ['Madhapur', 'Kondapur', 'Gachibowli', 'Hitech City', 'Kukatpally', 'Miyapur'];
  const PATH = ['CHEF_ACCEPTANCE_PENDING', 'CHEF_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  // created / updated are minutes from now; lines are [dish number, quantity]
  const order = (dishes, n, status, created, updated, lines, extra = {}) => {
    const items = lines.map(([d, quantity], k) => {
      const dish = dishes[(d - 1) % dishes.length];
      return {
        id: uid('b', n * 40 + k), menuItemId: dish.id, itemName: dish.itemName, category: dish.category, foodType: dish.foodType,
        unitPrice: dish.price, quantity, lineTotal: rupees(Math.round(dish.price * 100) * quantity),
      };
    });
    const food = items.reduce((sum, item) => sum + Math.round(item.lineTotal * 100), 0);
    const tax = Math.round(food * 0.05);
    const step = PATH.indexOf(status);
    const reached = step >= 0 ? PATH.slice(0, step + 1) : ['CHEF_ACCEPTANCE_PENDING', status];
    return {
      id: oid(n), checkoutId: uid('c', n), kitchenId: own, kitchenName: worst() ? `Amma Chethi Vanta ${LONG} Home Kitchen` : "Asha's Home Kitchen",
      status, currency: 'INR', foodSubtotal: rupees(food), platformFee: 5, taxAmount: rupees(tax), deliveryFee: 35, grandTotal: rupees(food + tax + 4000),
      chefResponseNote: null, prepTimeMinutes: step >= 1 ? 30 : null,
      deliveryAddress: {
        sourceAddressId: uid('7', n), recipientName: worst() ? `Venkata Satyanarayana ${LONG}` : PEOPLE[n % PEOPLE.length], contactPhoneNumber: '+919812345678',
        addressLine1: worst() ? fill('Flat 1204, Tower B, Sri Venkateswara Lakshmi Narasimha Residency, ', 250) : `Flat ${100 + (n % 80)}, Green Homes`,
        addressLine2: worst() ? fill('Opposite the old municipal school, second lane, ', 250) : 'Ayyappa Society', landmark: worst() ? fill('Behind the big banyan tree ', 160) : null,
        areaName: worst() ? `${LONG} Colony Extension Phase Two` : AREAS[n % AREAS.length], city: 'Hyderabad', state: 'Telangana', postalCode: '500081', latitude: 17.4483, longitude: 78.3915,
      },
      items, createdAt: iso(created), updatedAt: iso(updated),
      statusHistory: reached.map((s, k) => ({status: s, at: iso(created + ((updated - created) * k) / Math.max(1, reached.length - 1))})),
      ...extra,
    };
  };
  const acceptance = (from, last, to) => ({requestedAt: iso(from), lastChanceAt: last === null ? null : iso(last), expiresAt: iso(to), rejectionCode: null});
  const partner = eta => ({
    name: worst() ? `Mohammed Abdul ${LONG} Rahman Siddiqui` : 'Suresh K', phone: '+919900112233', photoUrl: img('chef-avatar-03.jpg'), pickupEtaAt: eta === null ? null : iso(eta),
  });
  const NOTE = 'Please make it less spicy and pack the curry separately.';
  const longNote = () => fill(`Please make it less spicy, pack the ${LONG} separately, and call the security desk on arrival because the bell does not work. `, 500);

  const buildOrders = dishes => {
    if (empty()) return [];
    const o = (...args) => order(dishes, ...args);
    const big = Array.from({length: 25}, (_, i) => [(i % 10) + 1, i === 0 ? 99 : (i % 9) + 1]);
    const note = worst() ? longNote() : NOTE;
    const list = [
      o(1, 'CHEF_ACCEPTANCE_PENDING', -1, -1, worst() ? big : [[1, 2], [7, 1], [8, 2]], {customerNote: note, chefAcceptance: acceptance(-1, 4, 4.5)}),
      // A meal-plan order: no checkout, a longer window, no last chance.
      o(2, 'CHEF_ACCEPTANCE_PENDING', -3, -3, [[2, 1], [7, 1]], {checkoutId: null, chefAcceptance: acceptance(-3, null, 20)}),
      o(3, 'CHEF_ACCEPTED', -12, -8, [[4, 2], [5, 1]], {customerNote: note}),
      o(4, 'PREPARING', -55, -42, worst() ? big : [[1, 1], [2, 1], [7, 3], [8, 1]], {prepTimeMinutes: 25}), // late
      o(5, 'READY_FOR_PICKUP', -50, -4, [[3, 2]], {deliveryPartner: partner(6), chefHandedOverAt: null, prepTimeMinutes: 20}),
      o(6, 'OUT_FOR_DELIVERY', -80, -15, [[1, 1], [8, 1]], {deliveryPartner: partner(null), chefHandedOverAt: iso(-16)}),
      o(7, 'DELIVERED', -150, -95, worst() ? big : [[2, 2], [7, 4]], {chefHandedOverAt: iso(-120), deliveryPartner: partner(null)}),
      o(8, 'CHEF_REJECTED', -200, -196, [[6, 2]], {
        chefResponseNote: worst() ? fill('Kitchen is too busy right now: the gas cylinder ran out and the next one comes only in the evening. ', 500) : 'An item is sold out',
        chefAcceptance: {...acceptance(-200, -196, -195.5), rejectionCode: 'CHEF_DECLINED'},
      }),
      o(9, 'CANCELLED', -260, -230, [[3, 1], [5, 1]]),
      o(10, 'PAID', -30, -30, [[1, 6], [8, 12]], {customerNote: note}), // the scheduled request below
      o(1002, 'REFUND_PENDING', -1500, -1480, [[4, 1]]),
      o(1003, 'REFUNDED', -2900, -2800, [[2, 1]]),
      o(1004, 'REFUND_FAILED', -4400, -4300, [[3, 3]]),
      o(1005, 'READY_FOR_PICKUP', -1700, -1600, [[1, 1]], {chefHandedOverAt: null}), // not picked up for more than a day
      o(1006, 'PAYMENT_PENDING', -2, -2, [[1, 1]]),
      o(1007, 'READY_FOR_PICKUP', -45, -10, [[2, 1], [5, 2]], {deliveryPartner: partner(-2), chefHandedOverAt: iso(-3)}),
      o(1011, 'PAID', -600, -600, [[3, 10]]),
      o(1012, 'PAID', -700, -700, [[2, 4], [7, 12]]),
    ];
    // 103 more new orders so the badge passes 99; they expire over the next 10 to 40 minutes.
    if (worst()) for (let k = 0; k < 103; k += 1) list.push(o(1100 + k, 'CHEF_ACCEPTANCE_PENDING', -5 - k / 20, -5 - k / 20, [[(k % 8) + 1, 1 + (k % 4)]], {chefAcceptance: acceptance(-5 - k / 20, null, 10 + (k % 30))}));
    // 62 days of finished orders, uneven on purpose (some days have none).
    let n = 2000;
    for (let d = 0; d < 62; d += 1) {
      const count = worst() ? 6 : d === 0 ? 2 : (d * 5 + 3) % 4;
      for (let k = 0; k < count; k += 1) {
        n += 1;
        const start = -(d * 1440) - 100 - k * 95;
        const status = n % 13 === 0 ? 'CANCELLED' : n % 17 === 0 ? 'CHEF_REJECTED' : 'DELIVERED';
        list.push(o(n, status, start, start + 48, [[(n % 5) + 1, 1 + (n % 3)], [(n % 3) + 6, 1 + (n % 2)]], n % 6 === 0 ? {checkoutId: null} : {}));
      }
    }
    return list;
  };

  // ---------------------------------------------------------------- money
  const buildEarnings = orders =>
    orders.filter(o => o.status === 'DELIVERED').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((o, i) => {
      const gross = Math.round(o.foodSubtotal * 100);
      const fee = Math.round(gross * 0.18);
      const tax = Math.round(gross * 0.01);
      const adjustment = i % 11 === 5 ? -Math.round(gross * 0.05) : i % 11 === 9 ? 2500 : 0;
      const age = (now() - Date.parse(o.updatedAt)) / 864e5;
      const status = i === 1 ? 'DRAFT' : i === 12 ? 'REVERSED' : age < 2 ? 'APPROVED' : age < 7 ? 'SETTLEMENT_PENDING' : 'SETTLED';
      return {
        id: uid('d', 5000 + i), orderId: o.id, chefIdentityId: ids.identity, orderSource: o.checkoutId ? 'ON_DEMAND' : 'SUBSCRIPTION', currency: 'INR',
        grossAmount: dec(gross), commissionAmount: dec(fee), taxWithheldAmount: dec(tax), adjustmentAmount: dec(adjustment), netPayable: dec(gross - fee - tax + adjustment),
        allocationReference: `alloc-${o.id.slice(0, 8)}`, status,
        reason: worst() ? fill('Order delivered; the packing charge was corrected after a review by the Craves finance team. ', 1000) : 'Order delivered',
        approvedAt: status === 'DRAFT' ? null : o.updatedAt, reversedAt: status === 'REVERSED' ? o.updatedAt : null, createdAt: o.updatedAt, updatedAt: o.updatedAt,
      };
    });
  const paise = value => Math.round(Number(value) * 100);
  const buildPayouts = earnings => {
    if (empty()) return [];
    const net = earnings.filter(e => e.status !== 'DRAFT' && e.status !== 'REVERSED').reduce((sum, e) => sum + paise(e.netPayable), 0);
    const rows = [['RESERVED', 3], ['SUBMITTING', 3], ['PROCESSING', 3], ['PAID', 15], ['UNKNOWN', 2], ['REVIEW_REQUIRED', 2], ['FAILED', 4], ['PAID', 15], ['REVERSED', 5], ['CANCELLED', 2], ['PAID', 15], ['PAID', 15]];
    if (worst()) for (let k = 0; k < 40; k += 1) rows.push(['FAILED', 1 + (k % 9)]);
    return rows.map(([status, percent], i) => ({
      id: uid('e', 7000 + i), amount: dec(Math.floor((net * percent) / 100)), mode: i % 2 ? 'AUTOMATIC' : 'MANUAL', status,
      providerStatus: worst() ? fill('beneficiary_bank_offline_retry_scheduled_', 120) : status.toLowerCase(),
      transferReference: status === 'PAID' ? (worst() ? fill('UTR2026122200098877665544332211', 240) : `UTR20261200${1000 + i}`) : null,
      createdAt: iso(-(i * 1440 * 5) - 600), payoutChannel: i % 3 ? 'RAZORPAYX' : 'CRAVES_MANUAL',
    }));
  };
  const IN_FLIGHT = new Set(['RESERVED', 'SUBMITTING', 'PROCESSING', 'UNKNOWN', 'REVIEW_REQUIRED']);
  const balance = s => {
    const counted = s.earnings.filter(e => e.status !== 'DRAFT' && e.status !== 'REVERSED');
    const sum = key => counted.reduce((total, e) => total + paise(e[key]), 0);
    const paid = s.payouts.filter(p => p.status === 'PAID').reduce((total, p) => total + paise(p.amount), 0);
    const flying = s.payouts.filter(p => IN_FLIGHT.has(p.status)).reduce((total, p) => total + paise(p.amount), 0);
    const gross = sum('grossAmount'), fee = sum('commissionAmount'), tax = sum('taxWithheldAmount'), other = sum('adjustmentAmount');
    const net = gross - fee - tax, owed = net + other - paid, base = Math.round(fee / 1.18);
    const hold = ctx.balance === 'hold', used = ctx.balance === 'used' || Boolean(s.withdrew);
    return {
      available: dec(hold || ctx.balance === 'zero' ? 0 : Math.max(0, owed - flying)), outstanding: dec(owed), reservedOrPaid: dec(paid + flying), onHold: hold,
      manualRequestUsedToday: used, nextManualRequestAt: iso(used ? 60 * 20 : 0), recentPayouts: s.payouts, executionEnabled: ctx.balance !== 'paused', payoutMode: 'RAZORPAYX',
      accounting: {
        recordedOrders: counted.length, grossFood: dec(gross), totalServiceFee: dec(fee), feeBeforeGst: dec(base), feeGst: dec(fee - base), withholding: dec(tax),
        originalNetEarnings: dec(net), recordedPayments: dec(paid), outstanding: dec(owed), otherLedgerMovements: dec(other), legacyRecords: 0,
      },
    };
  };

  // ---------------------------------------------------------------- kitchen
  const face = id => `https://qa.invalid/chef-avatars/${id}.jpg`; // the app shows its own bundled face for this file name
  const kitchenPhoto = n => ctx.img(`craves-demo-kitchen-${n%2+1}.jpg`); // the app accepts https only, so these never load here
  const buildKitchen = () => ({
    id: own, identityId: ids.identity, kitchenName: worst() ? `Amma Chethi Vanta ${LONG} Authentic Rayalaseema Home Kitchen` : "Asha's Home Kitchen",
    displayName: name().join(' '), description: worst() ? fill('Recipes from my grandmother in Kurnool, cooked in brass pots over a slow flame. ', 2000) : empty() ? null : 'Andhra home food, cooked fresh every day.',
    phoneNumber: '+919876543210', email: 'qa@example.com', addressLine1: worst() ? fill('Plot 45, Sri Lakshmi Narasimha Nilayam, Road No 12, ', 240) : 'Flat 302, Lotus Residency',
    addressLine2: worst() ? fill('Near the community hall and water tank, ', 240) : 'Ayyappa Society, Madhapur', landmark: worst() ? fill('Beside the temple arch ', 160) : 'Near the park', areaName: worst() ? `${LONG} Colony` : 'Madhapur',
    city: 'Hyderabad', state: 'Telangana', postalCode: '500081', latitude: 17.4483, longitude: 78.3915, status: empty() ? 'DRAFT' : 'ACTIVE', createdAt: iso(-60 * 24 * 90), updatedAt: iso(-600),
    chefPhotoUrl: empty() || ctx.avatar === 'none' ? null : face('chef-avatar-01'), kitchenPhotoUrl: empty() ? null : kitchenPhoto(1), kitchenPhotoUrls: empty() ? [] : [kitchenPhoto(1), kitchenPhoto(2)],
    cuisines: empty() ? [] : worst() ? ['Andhra', 'Hyderabadi', 'Rayalaseema', 'North Indian', 'South Indian', 'Indo-Chinese', 'Street food', 'Maharashtrian', `${LONG}`] : ['Andhra', 'Hyderabadi'],
    serviceAreas: empty() ? [] : worst() ? [...AREAS, ...AREAS.map(a => `${a} Extension Phase Two`)] : ['Madhapur', 'Kondapur'],
    socialLinks: {instagram: empty() ? null : worst() ? `https://instagram.com/${LONG.repeat(3)}` : 'https://instagram.com/asha.kitchen', facebook: null, youtube: null, website: null},
  });
  const window = (dayOfWeek, opensAt, closesAt, n) => ({id: uid('f', 100 + n), dayOfWeek, opensAt, closesAt});
  const buildSchedule = () => ({
    kitchenId: own, timezoneId: 'Asia/Kolkata', acceptingOrders: true, pausedUntil: null, pauseReason: null,
    weeklyWindows: empty() ? [] : worst()
      ? Array.from({length: 56}, (_, i) => window(Math.floor(i / 8) + 1, `${String((i % 8) * 3).padStart(2, '0')}:00:00`, i % 8 === 7 ? '23:59:00' : `${String((i % 8) * 3 + 3).padStart(2, '0')}:00:00`, i))
      // Sunday has no hours; Saturday has two ranges; the rest are open all day so a test run is always "open".
      : [1, 2, 3, 4, 5].map((d, i) => window(d, '00:00:00', '23:59:00', i)).concat([window(6, '00:00:00', '14:00:00', 5), window(6, '14:00:00', '23:59:00', 6)]),
  });

  // ---------------------------------------------------------------- meal plans and limits
  const DAYS = [1, 2, 3, 4, 5];
  const planItem = (dish, planN, i, isoDayOfWeek, slot, serviceTime, dayOfMonth = null) => ({
    id: uid('8', planN * 100 + i), menuItemId: dish.id, menuItemName: dish.itemName, menuItemCategory: dish.category, menuItemFoodType: dish.foodType, menuItemPrice: dish.price, menuItemCurrency: 'INR',
    quantity: 1 + (i % 2), isoDayOfWeek, dayOfMonth, mealSlotCode: slot, serviceTime, sequenceNumber: i + 1,
  });
  const schedule = (planId, items, recurrenceType = 'WEEKLY') => ({
    planId, recurrenceType, timezone: 'Asia/Kolkata', serviceTime: null, generationLeadHours: 24, status: 'ACTIVE', version: 1, items, createdAt: iso(-60 * 24 * 20), updatedAt: iso(-60 * 24 * 2), activatedAt: iso(-60 * 24 * 10),
  });
  const buildPlans = dishes => {
    if (empty()) return {plans: [], schedules: {}};
    const rows = [
      // name, period, amount, status, accepting, subscribers, reason
      ['Weekly Home Lunch', 'WEEKLY', 799, 'ACTIVE', true, 8, null],
      ['Fortnightly Dinner Box', 'FORTNIGHTLY', 1899, 'ACTIVE', false, 3, null], // paused: takes no new subscribers
      ['Monthly Full Day Plan', 'MONTHLY', 5499, 'PENDING_APPROVAL', true, 0, null],
      ['Weekend Special', 'WEEKLY', 499, 'DRAFT', true, 0, null], // no menu yet
      ['Diet Lunch Plan', 'WEEKLY', 899, 'REJECTED', true, 0, 'Please add a photo and make the description longer.'],
      ['Old Tiffin Plan', 'MONTHLY', 2999, 'INACTIVE', false, 0, null],
    ];
    const plans = rows.map(([title, billingPeriod, amount, status, acceptingSubscribers, activeSubscriberCount, reviewReason], i) => ({
      id: ids.plan(i + 1), planCode: `PLAN-${i + 1}`, name: worst() ? `${title} ${LONG} with Seasonal Fruit, Curd and Sweet` : title,
      description: worst() ? fill('Rice, dal, two curries, curd and a sweet, planned by a home cook with thirty years of practice. ', 2000) : i === 3 ? null : 'Rice, dal, a curry and curd, changed every day.',
      billingPeriod, amount: worst() ? `${1234567 + i}.50` : amount, currency: 'INR', status,
      reviewReason: reviewReason && worst() ? fill('The photo is blurred, the price is not clear and the dinner on Friday has no dish. ', 1500) : reviewReason,
      submittedAt: status === 'DRAFT' ? null : iso(-60 * 24 * 12), reviewedAt: ['ACTIVE', 'REJECTED', 'INACTIVE'].includes(status) ? iso(-60 * 24 * 11) : null,
      imageUrl: i === 0 ? '/api/v1/qa-image/daily-home-feasts.jpg' : i === 2 ? '/api/v1/qa-image/home-kitchen-picks.jpg' : null, acceptingSubscribers, activeSubscriberCount: worst() ? activeSubscriberCount * 1234 : activeSubscriberCount,
      createdAt: iso(-60 * 24 * (20 + i)), updatedAt: iso(-60 * 24 * (2 + i)),
    }));
    const slots = [['BREAKFAST', '08:30:00'], ['LUNCH', '13:00:00'], ['SNACK', '17:00:00'], ['DINNER', '20:00:00']];
    const weekly = (n, days, use) => schedule(ids.plan(n), days.flatMap((d, a) => use.map((s, b) => planItem(dishes[(a * 3 + b) % 8], n, a * use.length + b, d, slots[s][0], slots[s][1]))));
    return {
      plans,
      schedules: {
        [ids.plan(1)]: weekly(1, DAYS, [1]), [ids.plan(2)]: weekly(2, [...DAYS, 6], [3]), [ids.plan(3)]: weekly(3, [...DAYS, 6, 7], [0, 1, 2, 3]), [ids.plan(5)]: weekly(5, DAYS, [1]),
        [ids.plan(6)]: schedule(ids.plan(6), [1, 8, 15, 22].map((d, i) => planItem(dishes[2], 6, i, null, 'BREAKFAST', '08:30:00', d)), 'MONTHLY'),
      },
    };
  };
  const rule = (n, extra) => ({id: uid('9', n), chefIdentityId: ids.identity, recurringReservedUnits: 0, recurringAvailableUnits: 0, recurringDeficitUnits: 0, version: 1, updatedAt: iso(-3000), ...extra});
  const held = (n, extra) => ({id: uid('9', n), chefIdentityId: ids.identity, heldUnits: 0, committedUnits: 0, deficitUnits: 0, updatedAt: iso(-3000), ...extra});
  const buildCapacity = () => {
    const base = {chefIdentityId: ids.identity, adminSalesFrozen: false, freezeReason: null, slotRules: [], menuItemRules: [], dateOverrides: [], menuItemDateOverrides: [], openIncidentCount: 0};
    if (empty()) return base;
    const total = worst() ? 100000 : 20, sub = worst() ? 99999 : 10, booked = worst() ? 98765 : 8;
    const reason = worst() ? fill('Family function at home, only a small batch is possible that day. ', 1000) : 'Family function';
    return {
      ...base,
      slotRules: [...DAYS.map(d => rule(d, {isoDayOfWeek: d, mealSlotCode: 'LUNCH', totalCapacityUnits: total, subscriptionCapacityUnits: sub, salesEnabled: true, recurringReservedUnits: booked, recurringAvailableUnits: sub - booked})),
        // Dinner is over-booked: 3 plates reserved, 2 allowed.
        ...DAYS.map(d => rule(10 + d, {isoDayOfWeek: d, mealSlotCode: 'DINNER', totalCapacityUnits: 12, subscriptionCapacityUnits: 2, salesEnabled: true, recurringReservedUnits: 3, recurringAvailableUnits: -1, recurringDeficitUnits: 1}))],
      menuItemRules: [1, 2, 4].flatMap((dish, k) => DAYS.map(d => rule(100 + k * 10 + d, {menuItemId: ids.dish(dish), isoDayOfWeek: d, mealSlotCode: 'LUNCH', maxSubscriptionUnits: total / 4, salesEnabled: dish !== 4, recurringReservedUnits: 2, recurringAvailableUnits: total / 4 - 2}))),
      dateOverrides: [held(200, {serviceDate: day(1), mealSlotCode: 'LUNCH', totalCapacityUnits: 0, subscriptionCapacityUnits: 0, closed: true, reason}), held(201, {serviceDate: day(4), mealSlotCode: 'LUNCH', totalCapacityUnits: 15, subscriptionCapacityUnits: 5, closed: false, reason})],
      menuItemDateOverrides: [held(300, {menuItemId: ids.dish(1), serviceDate: day(2), mealSlotCode: 'LUNCH', maxSubscriptionUnits: 6, closed: false, reason})],
      openIncidentCount: 1,
    };
  };

  // ---------------------------------------------------------------- customer-made plan requests
  const buildRequests = dishes => {
    if (empty()) return [];
    let m = 0;
    const meal = (isoDayOfWeek, mealSlotCode, dish, status, suggestion = null) => {
      m += 1;
      const d = dishes[dish - 1];
      return {
        id: uid('a', 300 + m), isoDayOfWeek, mealSlotCode, chefIdentityId: ids.identity, kitchenId: own, kitchenName: "Asha's Home Kitchen", menuItemId: d.id, itemName: d.itemName, quantity: worst() ? 12 : 1 + (m % 2), unitPrice: d.price,
        status, answerBy: status === 'WAITING_CHEF' ? iso(60 * 7) : null, replacementUsed: m % 3 === 0, suggestion,
      };
    };
    const suggestion = (n, kind, extra) => ({
      id: uid('a', 600 + n), kind, menuItemId: null, itemName: null, unitPrice: null, isoDayOfWeek: null, mealSlotCode: null, swapWithMealId: null,
      note: worst() ? fill('I cook this only on weekends, could we change the day please? ', 500) : 'I cook this only on weekends.', status: kind === 'SWAP' ? 'WAITING_OTHER_CHEF' : 'WAITING_CUSTOMER', ...extra,
    });
    const swap = {suggestionId: uid('a', 699), fromIsoDayOfWeek: 2, fromMealSlotCode: 'LUNCH', toIsoDayOfWeek: 4, toMealSlotCode: 'DINNER', answerBy: iso(60 * 5)};
    const rows = [
      ['Priya', 'WAITING', 'WEEKLY', 1, [meal(1, 'LUNCH', 1, 'WAITING_CHEF'), meal(3, 'LUNCH', 2, 'WAITING_CHEF'), meal(5, 'DINNER', 4, 'WAITING_CHEF')]],
      ['Ravi', 'WAITING', 'MONTHLY', 4, [meal(2, 'LUNCH', 2, 'ACCEPTED'), meal(6, 'BREAKFAST', 3, 'ACCEPTED')], 'swap'],
      ['Fatima', 'WAITING', 'FORTNIGHTLY', 2, [meal(1, 'DINNER', 1, 'ACCEPTED')]],
      ['John', 'WAITING', 'WEEKLY', 1, [
        meal(4, 'LUNCH', 4, 'SUGGESTED', suggestion(1, 'DISH', {menuItemId: ids.dish(2), itemName: dishes[1].itemName, unitPrice: dishes[1].price})),
        meal(5, 'LUNCH', 5, 'SWAP_ASKED', suggestion(2, 'SWAP', {isoDayOfWeek: 6, mealSlotCode: 'LUNCH', swapWithMealId: uid('a', 999)})),
      ]],
      ['Lakshmi', 'READY_TO_PAY', 'WEEKLY', 1, [meal(1, 'BREAKFAST', 3, 'ACCEPTED')]],
      ['Arjun', 'STARTED', 'MONTHLY', 4, [meal(1, 'LUNCH', 1, 'ACCEPTED'), meal(2, 'LUNCH', 2, 'ACCEPTED')]],
      ['Sneha', 'REJECTED', 'WEEKLY', 1, [meal(7, 'DINNER', 1, 'REJECTED')]],
      ['Kiran', 'CANCELLED', 'WEEKLY', 1, [meal(3, 'DINNER', 4, 'ACCEPTED')]],
      ['Meena', 'EXPIRED', 'FORTNIGHTLY', 2, [meal(6, 'DINNER', 2, 'WAITING_CHEF')]],
    ];
    return rows.map(([first, status, billingPeriod, weeks, meals, asks], i) => ({
      requestId: uid('a', 200 + i), status, customerFirstName: worst() ? `${first} Venkatalakshminarasimha` : first, customerArea: i === 2 ? null : worst() ? `${LONG} Colony Extension` : AREAS[i % AREAS.length],
      billingPeriod, weeks, meals, swapQuestions: asks ? [{...swap, mealId: meals[0].id}] : [], suggested: [],
    }));
  };
  const requestView = r => {
    const open = r.status === 'WAITING';
    const toAnswer = open && (r.swapQuestions.length > 0 || r.meals.some(x => x.status === 'WAITING_CHEF'));
    const weekly = r.meals.reduce((sum, x) => sum + Math.round(x.unitPrice * 100) * x.quantity, 0);
    const {suggested, ...rest} = r;
    return {
      ...rest, bucket: toAnswer ? 'TO_ANSWER' : open || r.status === 'READY_TO_PAY' ? 'WAITING_OTHERS' : 'CLOSED', weeklyAmount: dec(weekly), totalAmount: dec(weekly * r.weeks),
      answerBy: toAnswer ? iso(r.swapQuestions.length ? 60 * 5 : 60 * 7) : null,
    };
  };

  // ---------------------------------------------------------------- reviews, scheduled requests
  const TAGS = ['TASTY', 'GOOD_PORTION', 'WELL_PACKED', 'ON_TIME', 'TOO_SPICY', 'HOME_STYLE', 'FRESH', 'VALUE_FOR_MONEY', 'POLITE_CHEF', 'VERY_VERY_LONG_FEEDBACK_TAG_THAT_MAY_NOT_FIT_ON_ONE_LINE'];
  const TEXTS = ['Tasted just like home. Will order again!', 'Good food but the curry was a little salty.', null, 'Biryani was excellent and still hot when it came.', 'Portion was small for the price.', 'Superb!'];
  const buildReviews = () =>
    empty() ? [] : Array.from({length: worst() ? 130 : 24}, (_, i) => {
      const overall = [5, 4, 5, 5, 3, 5, 4, 2, 5, 1][i % 10];
      return {
        reviewId: uid('a', 4000 + i), kitchenId: own, overallRating: overall, foodTasteRating: overall, portionValueRating: i % 4 ? overall : null, packagingRating: i % 3 ? 5 : null, accuracyRating: 5, chefPreparationRating: null, deliveryRating: i % 2 ? 4 : null,
        reviewText: worst() ? (i % 3 === 0 ? fill(`The ${LONG} was wonderful and my whole family enjoyed it, although it came a little late and the box had leaked. `, 2000) : LONG) : TEXTS[i % 6],
        tagCodes: worst() ? TAGS : overall > 3 ? TAGS.slice(i % 4, (i % 4) + 2) : i % 2 ? ['TOO_SPICY'] : [], mediaAssetIds: [], helpfulCount: worst() ? 123456 : i % 5, publishedAt: iso(-i * 1700 - 90),
      };
    });
  const average = (rows, key) => {
    const marks = rows.map(r => r[key]).filter(v => v !== null);
    return marks.length ? Math.round((marks.reduce((a, b) => a + b, 0) / marks.length) * 10) / 10 : null;
  };
  const buildScheduled = () => {
    if (empty()) return [];
    const row = (n, orderId, hours, scheduleStatus, responseStatus, paymentGate = 'PAYMENT_AFTER_ALL_CHEFS_CONFIRM') => ({
      scheduleRequestId: uid('a', 5000 + n), checkoutId: uid('c', n), orderId, kitchenId: own, requestedFulfilmentAt: iso(hours * 60), requestedTimezone: 'Asia/Kolkata', scheduleStatus, responseStatus, paymentGate,
      responseNote: responseStatus === 'REJECTED' ? (worst() ? fill('Closed that day for a family function. ', 500) : 'Closed that day') : null, responseVersion: responseStatus === 'PENDING' ? 1 : 2, respondedAt: responseStatus === 'PENDING' ? null : iso(-60), createdAt: iso(-600 - n),
    });
    const rows = [
      row(1, oid(10), 26, 'PENDING_CHEF_CONFIRMATION', 'PENDING'), row(2, oid(1011), 50, 'PENDING_CHEF_CONFIRMATION', 'PENDING', 'PAYMENT_BEFORE_CHEF_CONFIRMATION'),
      row(3, oid(1012), 74, 'CONFIRMED', 'ACCEPTED'), row(4, oid(1013), 98, 'REJECTED', 'REJECTED'), row(5, oid(1014), 30, 'CANCELLED', 'ACCEPTED'),
    ];
    if (worst()) for (let k = 0; k < 35; k += 1) rows.push(row(20 + k, oid(1100 + k), 28 + k * 5, 'PENDING_CHEF_CONFIRMATION', 'PENDING'));
    return rows.sort((a, b) => a.requestedFulfilmentAt.localeCompare(b.requestedFulfilmentAt) || a.scheduleRequestId.localeCompare(b.scheduleRequestId));
  };

  // ---------------------------------------------------------------- application and bank
  const status = s => s.appliedStatus || ctx.chefStatus || 'APPROVED';
  const fssaiState = () => ctx.fssai || (empty() ? 'missing' : 'verified');
  const canSell = () => fssaiState() === 'verified';
  const notReady = () => err(409, 'CHEF_SELLING_NOT_READY', 'Your kitchen can go live once your FSSAI number is verified.');
  const document = (n, documentType, state = 'APPROVED') => ({
    id: uid('5', 9000 + n), documentType, originalFileName: worst() ? `${LONG}-${documentType.toLowerCase()}-scan-from-my-phone-final-copy-${n}.jpeg` : `${documentType.toLowerCase()}.jpg`, blobContainer: 'proofs', blobName: `p/${n}.jpg`, contentType: 'image/jpeg', fileSizeBytes: 812345,
    status: state, reviewReason: state === 'REJECTED' ? (worst() ? fill('The photo is blurred and the name cannot be read. Please take it again in daylight. ', 1000) : 'The photo is blurred. Please upload it again.') : null,
    reviewedAt: state === 'UPLOADED' ? null : iso(-60 * 24 * 60), createdAt: iso(-60 * 24 * 70), updatedAt: iso(-60 * 24 * 60),
  });
  const buildDocuments = () => {
    if ((ctx.chefStatus === 'NOT_SUBMITTED' && ctx.draft !== '1')) return [];
    const state = !ctx.chefStatus || ctx.chefStatus === 'APPROVED' ? 'APPROVED' : 'UPLOADED';
    const redo = ctx.review === 'MORE_INFORMATION_REQUIRED';
    return ['KITCHEN_PHOTO_1', 'KITCHEN_PHOTO_2', 'SELECTED_PROOF_FRONT', 'SELECTED_PROOF_BACK', 'APPLICANT_PHOTO', 'GOVERNMENT_ID_FRONT'].map((type, i) => document(i, type, redo && i === 2 ? 'REJECTED' : state));
  };
  const buildDetails = () => {
    if (ctx.chefStatus === 'NOT_SUBMITTED' && ctx.draft !== '1') return null;
    const [firstName, lastName] = name();
    const k = buildKitchen();
    return {
      email: 'qa@example.com', firstName, lastName, dateOfBirth: '1990-04-12', kitchenName: k.kitchenName, kitchenDescription: k.description || '', addressLine1: k.addressLine1, addressLine2: k.addressLine2, landmark: k.landmark, city: k.city, state: k.state, postalCode: k.postalCode,
      latitude: k.latitude, longitude: k.longitude, proofKind: 'AADHAAR', otherGovernmentId: '', fssaiNumber: fssaiState() === 'missing' ? '' : '10023456789012', language: 'en', proofHasBack: true,
    };
  };
  const rejection = () => (worst() ? fill('The kitchen photos do not show a clean cooking space and the identity document does not match the name on the bank account. ', 2000) : 'The kitchen photos do not show a clean cooking space.');
  const application = s => {
    const st = status(s);
    const none = st === 'NOT_SUBMITTED';
    const d = s.details || buildDetails() || {};
    const text = key => (none ? null : d[key] || null);
    const reviewed = st === 'APPROVED' || st === 'REJECTED';
    return {
      id: none ? null : ids.chefApplication, identityId: ids.identity, phoneNumber: '+919876543210', email: text('email'), firstName: text('firstName'), lastName: text('lastName'), addressLine1: text('addressLine1'), addressLine2: text('addressLine2'), landmark: text('landmark'),
      city: text('city'), state: text('state'), postalCode: text('postalCode'), latitude: none ? null : d.latitude ?? null, longitude: none ? null : d.longitude ?? null, status: st, rejectionReason: st === 'REJECTED' ? rejection() : null, submittedAt: none ? null : iso(-60 * 24 * 71),
      reviewedAt: reviewed ? iso(-60 * 24 * 60) : null, reviewedByIdentityId: reviewed ? ids.misc(1) : null, documents: none ? [] : s.documents,
    };
  };
  const onboarding = s => {
    const st = status(s);
    const more = st === 'PENDING' && ctx.review === 'MORE_INFORMATION_REQUIRED' && !s.appliedStatus;
    const a = application(s);
    return {
      enabled: true, legacy: false, version: s.version, submitted: st !== 'NOT_SUBMITTED' && !more, bankEnrollmentRequired: true, phoneNumber: '+919876543210', details: s.details,
      application: {id: a.id, status: st, rejectionReason: a.rejectionReason, submittedAt: a.submittedAt, reviewedAt: a.reviewedAt, referenceCode: a.id ? 'CRV-CHEF-2026-00042' : null},
      documents: s.documents, requiredDocuments: ctx.pan === '1' ? ['TAX_ID_CARD', 'SELECTED_PROOF_FRONT', ...(s.details?.proofKind === 'AADHAAR' || (s.details?.proofKind === 'OTHER_GOVERNMENT_ID' && s.details?.proofHasBack !== false) ? ['SELECTED_PROOF_BACK'] : []), 'KITCHEN_PHOTO_1', 'KITCHEN_PHOTO_2'] : [], supportPhone: '+914012345678', supportEmail: 'support@example.com',
      progress: {
        status: st === 'PENDING' ? (more ? 'MORE_INFORMATION_REQUIRED' : ctx.review || 'SUBMITTED') : st === 'NOT_SUBMITTED' ? 'DRAFT' : st, reason: more ? 'Please upload a clearer photo of your document.' : a.rejectionReason,
        nextAction: st === 'NOT_SUBMITTED' || more ? 'EDIT_APPLICATION' : st === 'REJECTED' ? 'CONTACT_SUPPORT' : 'WAIT', fssaiVerified: fssaiState() === 'verified', termsVersion: 'craves-chef-terms-20261008-v1', sections: more ? ['kitchen', 'documents'] : [],
      },
      callbackRequest: s.callback,
    };
  };
  const BANK_MESSAGES = {VERIFIED: 'Your bank account is verified.', NAME_MISMATCH: 'The name on the bank account does not match your application.', VALIDATION_FAILED: 'The bank could not find this account.', APPLICANT_ACTION_REQUIRED: 'Please check your bank details.'};
  const bankStatus = s => {
    const want = ctx.bank || (status(s) === 'NOT_SUBMITTED' && ctx.draft !== '1' ? 'none' : 'VERIFIED');
    const approved = status(s) === 'APPROVED';
    if (s.bank) return {...s.bank, applicationApproved: approved};
    if (want === 'none') return {id: null, state: 'NOT_SUBMITTED', lastFour: null, ifsc: null, bankValidated: false, applicationApproved: approved, automaticActivation: true, message: 'Add your bank account.', updatedAt: null, accountHolderName: null, bankName: null, branchName: null};
    const upi = want === 'upi';
    const state = upi ? 'VERIFIED' : want;
    return {
      id: ids.misc(40), state, lastFour: upi ? null : '4821', ifsc: upi ? null : 'SBIN0001234', bankValidated: state === 'VERIFIED', applicationApproved: approved, automaticActivation: true, message: BANK_MESSAGES[state] || 'We are checking your account.', updatedAt: iso(-60 * 24 * 30),
      accountHolderName: name().join(' '), bankName: upi ? 'UPI' : worst() ? 'The Hongkong and Shanghai Banking Corporation Limited (HSBC India)' : 'State Bank of India', branchName: upi ? 'as•••@okaxis' : worst() ? `${LONG} Main Road Commercial Branch` : 'Madhapur',
    };
  };

  // ---------------------------------------------------------------- state
  const S = () => {
    const key = `chef:${worst() ? 'worst' : empty() ? 'empty' : 'normal'}:${ctx.chefStatus || ''}:${ctx.review || ''}:${ctx.draft || ''}`;
    if (!ctx.state[key]) {
      const dishes = buildDishes();
      const orders = buildOrders(dishes);
      const earnings = buildEarnings(orders);
      ctx.state[key] = {
        dishes, orders, earnings, payouts: buildPayouts(earnings), kitchen: buildKitchen(), kitchenSaved: false, schedule: buildSchedule(), overrides: {}, settings: {autoAcceptOrders: false, defaultPrepMinutes: empty() ? null : worst() ? 120 : 25},
        ...buildPlans(dishes), capacity: buildCapacity(), requests: buildRequests(dishes), reviews: buildReviews(), scheduled: buildScheduled(),
        details: buildDetails(), documents: buildDocuments(), version: 1, callback: null, bank: null, next: 1, added: 0,
      };
    }
    return ctx.state[key];
  };
  const fresh = (s, prefix) => uid(prefix, 20000 + s.next++);

  const viewOrder = o => {
    if (o.status === 'CHEF_ACCEPTANCE_PENDING') {
      if (ctx.timer === 'hold') o.chefAcceptance = acceptance(-1, 4, 4.5);
      else if (ctx.timer === 'last') o.chefAcceptance = acceptance(-5, -0.02, 0.48);
      else if (Date.parse(o.chefAcceptance.expiresAt) <= now()) {
        o.updatedAt = o.chefAcceptance.expiresAt;
        o.chefAcceptance = {...o.chefAcceptance, rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'};
        o.status = 'CHEF_REJECTED';
      }
    }
    return o.chefAcceptance ? {...o, chefAcceptance: {...o.chefAcceptance, serverTime: iso()}, chefAcceptanceExpiresAt: o.chefAcceptance.expiresAt} : o;
  };
  const newestFirst = list => list.map(viewOrder).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const moveOrder = (id, from, to, change = {}) => {
    const o = S().orders.find(x => x.id === id);
    if (!o) return missing('ORDER');
    viewOrder(o);
    if (!from.includes(o.status)) return err(409, 'ORDER_STATUS_CONFLICT', 'This order has moved on.');
    if (to) {
      o.status = to;
      o.updatedAt = iso();
      o.statusHistory = [...o.statusHistory, {status: to, at: o.updatedAt}];
    }
    Object.assign(o, change);
    return viewOrder(o);
  };
  const withDish = (id, change) => {
    const dish = S().dishes.find(d => d.id === id);
    if (!dish) return missing('MENU_ITEM');
    const refused = change(dish);
    if (refused) return refused;
    dish.updatedAt = iso();
    return dish;
  };
  const oneCover = dish => { if (dish.images.length && !dish.images.some(i => i.primary)) dish.images[0].primary = true; };
  const withPlan = (id, change) => {
    const plan = S().plans.find(p => p.id === id);
    if (!plan) return missing('PLAN');
    const refused = change(plan);
    if (refused) return refused;
    plan.updatedAt = iso();
    return plan;
  };
  const withMeal = (requestId, mealId, change) => {
    const r = S().requests.find(x => x.requestId === requestId);
    const meal = r && r.meals.find(x => x.id === mealId);
    if (!meal) return missing('PLAN_REQUEST');
    if (r.status !== 'WAITING' || meal.status !== 'WAITING_CHEF') return err(409, 'PLAN_REQUEST_MEAL_NOT_WAITING', 'This meal was already answered.');
    return change(meal, r) || requestView(r);
  };
  const upsert = (list, same, build) => {
    const i = list.findIndex(same);
    const saved = build(i >= 0 ? list[i] : null);
    if (i >= 0) list[i] = saved; else list.push(saved);
    return saved;
  };
  const noKitchen = () => ctx.kitchen === 'none' && !S().kitchenSaved;
  const kitchenView = () => {
    const s = S();
    return {...s.kitchen, status: !s.kitchenSaved && ctx.kitchen && ctx.kitchen !== 'none' ? ctx.kitchen : s.kitchen.status};
  };

  const saveOnboarding = ({body}) => {
    const s = S();
    if (body.expectedVersion !== s.version) return err(409, 'ONBOARDING_VERSION_CONFLICT', 'Your application changed. Reload it.');
    s.details = {...(s.details || {}), ...body.details};
    s.version += 1;
    return onboarding(s);
  };
  const K = '/api/v1/kitchens/me', O = '/api/v1/chef/orders', C = '/api/v1/chef/subscription-capacity', P = '/api/v1/chef/subscription-plans', R = '/api/v1/chef/plan-requests', N = '/api/v1/chef/onboarding', B = '/api/v1/chef-onboarding/bank', A = '/api/v1/advanced';

  return [
    // Application and onboarding
    ['GET', '/api/v1/chef/application', ({query}) => (query.get('evidence') === 'true' ? application(S()).documents : application(S()))],
    ['POST', '/api/v1/chef/application', ({body}) => { const s = S(); s.details = {...(buildDetails() || {}), dateOfBirth: '1990-04-12', kitchenName: '', ...s.details, ...body}; s.appliedStatus = 'PENDING'; return application(s); }],
    ['POST', '/api/v1/chef/application/proof-files', ({query, raw}) => {
      const s = S(), type = query.get('documentType') || field(raw, 'documentType');
      const saved = {...document(s.next, type, 'UPLOADED'), id: fresh(s, '5')};
      s.documents = [...s.documents.filter(d => d.documentType !== type), saved];
      return saved;
    }],
    ['GET', N, () => onboarding(S())],
    ['PUT', N, saveOnboarding],
    ['PATCH', N, saveOnboarding],
    ['POST', `${N}/submit`, () => { const s = S(); s.appliedStatus = 'PENDING'; s.version += 1; return onboarding(s); }],
    ['POST', `${N}/help`, () => { const s = S(); s.callback = {caseNumber: 'CRV-0000000987', status: 'OPEN', requestedAt: iso()}; return {caseNumber: s.callback.caseNumber}; }],
    ['GET', `${N}/content`, ({query}) => empty() ? [] : ['ARTICLE', 'VIDEO'].map((kind, i) => ({id: ids.misc(60 + i), language: query.get('language') || 'en', title: worst() ? fill('How to apply for your FSSAI registration step by step ', 160) : i ? 'Watch: apply for FSSAI' : 'How to apply for FSSAI', kind, body: i ? null : 'Open the FoSCoS website, choose Registration, fill in your kitchen address and pay the fee.', published: true, ready: true}))],
    ['GET', `${N}/content/:id/playback`, () => ({url: 'https://qa.invalid/guide.mp4'})],
    ['GET', `${N}/documents/:id/preview`, () => ({url: 'https://qa.invalid/document.jpg'})],
    ['DELETE', `${N}/documents/:id`, ({params: [id]}) => { const s = S(); s.documents = s.documents.filter(d => d.id !== id); s.version += 1; return onboarding(s); }],
    ['POST', '/api/v1/ocr/read', ({raw}) => field(raw, 'kind') === 'MENU'
      ? {items: empty() ? [] : (worst() ? WORST_NAMES : DISHES.map(d => d[0])).slice(0, 6).map((title, i) => ({name: title, nameInEnglish: title, price: i === 3 ? 'ask' : String(120 + i * 35), description: worst() ? fill(`Served with ${LONG}. `, 500) : 'Served hot'}))}
      : {fields: empty() ? {} : {name: name().join(' '), dateOfBirth: '1990-04-12', accountNumber: '123456784821', ifsc: 'SBIN0001234', fssaiNumber: '10023456789012'}}],

    // Bank. IFSC starting XXXX is not found; an account number ending 0000 is invalid.
    ['GET', B, () => bankStatus(S())],
    ['POST', B, ({body}) => {
      const s = S(), upi = String(body.accountNumber).includes('@');
      s.bank = {
        id: fresh(s, 'a'), state: 'VALIDATING', lastFour: upi ? null : String(body.accountNumber).slice(-4), ifsc: body.ifsc || null, bankValidated: false, applicationApproved: false, automaticActivation: true, message: 'We are checking your account.', updatedAt: iso(),
        accountHolderName: body.accountHolderName, bankName: upi ? 'UPI' : 'State Bank of India', branchName: upi ? `${String(body.accountNumber).slice(0, 2)}•••@${String(body.accountNumber).split('@')[1]}` : 'Madhapur',
      };
      return bankStatus(s);
    }],
    ['POST', `${B}/name`, ({body}) => (String(body.accountNumber).endsWith('0000') ? {status: 'INVALID'} : {status: 'FOUND', nameAtBank: name().join(' ').toUpperCase()})],
    ['GET', `${B}/ifsc/:ifsc`, ({params: [ifsc]}) => (ifsc.startsWith('XXXX') ? missing('IFSC') : {ifsc, bankName: worst() ? 'The Hongkong and Shanghai Banking Corporation Limited (HSBC India)' : 'State Bank of India', branchName: worst() ? `${LONG} Main Road Commercial Branch` : 'Madhapur'})],

    // Kitchen
    ['GET', K, () => (noKitchen() ? missing('KITCHEN_PROFILE') : kitchenView())],
    ['PUT', K, ({body}) => {
      const s = S();
      if (body.status === 'ACTIVE' && s.kitchen.status !== 'ACTIVE' && !canSell()) return notReady();
      s.kitchen = {...s.kitchen, ...body, updatedAt: iso()};
      s.kitchenSaved = true;
      return kitchenView();
    }],
    ['POST', `${K}/photos`, ({query}) => {
      const s = S(), k = s.kitchen;
      if (query.get('kind') === 'CHEF') k.chefPhotoUrl = face('chef-avatar-02');
      else {
        if (k.kitchenPhotoUrls.length > 1) return err(409, 'KITCHEN_PHOTO_LOCKED', 'Both kitchen photos are already added.');
        k.kitchenPhotoUrls = [...k.kitchenPhotoUrls, kitchenPhoto(k.kitchenPhotoUrls.length + 1)];
        k.kitchenPhotoUrl = k.kitchenPhotoUrls[0];
      }
      return kitchenView();
    }],
    ['DELETE', `${K}/photos/:kind`, ({params: [kind]}) => { const k = S().kitchen; if (kind === 'CHEF') k.chefPhotoUrl = null; else { k.kitchenPhotoUrls = []; k.kitchenPhotoUrl = null; } return kitchenView(); }],
    ['PUT', `${K}/chef-avatar`, ({body}) => { S().kitchen.chefPhotoUrl = face(body.avatarId); return kitchenView(); }],
    ['GET', `${K}/settings`, () => S().settings],
    ['PUT', `${K}/settings`, ({body}) => (S().settings = {autoAcceptOrders: body.autoAcceptOrders, defaultPrepMinutes: body.defaultPrepMinutes ?? null})],
    ['GET', `${K}/schedule`, () => { const v = S().schedule; return ctx.hours === 'closed' ? {...v, weeklyWindows: [1, 2, 3, 4, 5, 6, 7].map(d => window(d, '23:58:00', '23:59:00', 60 + d))} : v; }],
    ['PUT', `${K}/schedule`, ({body}) => { const s = S(); return (s.schedule = {...s.schedule, acceptingOrders: body.acceptingOrders, pausedUntil: body.pausedUntil, pauseReason: body.pauseReason, weeklyWindows: body.weeklyWindows.map(w => ({id: fresh(s, 'f'), ...w}))}); }],
    ['GET', `${K}/schedule/overrides/:date`, ({params: [date]}) => S().overrides[date] || err(404, 'SCHEDULE_OVERRIDE_NOT_FOUND', 'No special hours for this day.')],
    ['PUT', `${K}/schedule/overrides/:date`, ({params: [date], body}) => { const s = S(); return (s.overrides[date] = {kitchenId: own, serviceDate: date, closed: body.closed, reason: body.reason, windows: body.windows.map(w => ({id: fresh(s, 'f'), ...w}))}); }],
    ['DELETE', `${K}/schedule/overrides/:date`, ({params: [date]}) => { delete S().overrides[date]; return null; }],

    // Menu
    ['GET', `${K}/menu-items`, () => (noKitchen() ? err(409, 'KITCHEN_PROFILE_REQUIRED', 'Save your kitchen first.') : S().dishes)],
    ['POST', `${K}/menu-items`, ({body}) => {
      if (noKitchen()) return err(409, 'KITCHEN_PROFILE_REQUIRED', 'Save your kitchen first.');
      if ((body.status === 'ACTIVE' || body.available) && !canSell()) return notReady();
      const s = S();
      // browse.js serves labels and food facts for dish numbers up to 80 only.
      const dish = {description: null, servesCount: null, preparationTimeMinutes: null, spiceLevel: null, ...body, id: ids.dish(80 - s.added++), kitchenId: own, currency: 'INR', available: Boolean(body.available), status: body.status || 'DRAFT', images: [], createdAt: iso(), updatedAt: iso()};
      s.dishes.unshift(dish);
      return dish;
    }],
    ['PATCH', `${K}/menu-items/availability`, ({body}) => {
      const s = S();
      const items = body.changes.map(c => { const d = s.dishes.find(x => x.id === c.menuItemId); const changed = Boolean(d) && d.available !== c.available; if (d) d.available = c.available; return {menuItemId: c.menuItemId, available: c.available, changed}; });
      return {requestedCount: items.length, changedCount: items.filter(i => i.changed).length, items};
    }],
    ['PUT', `${K}/menu-items/:id`, ({params: [id], body}) => withDish(id, d => { if (body.status === 'ACTIVE' && d.status !== 'ACTIVE' && !canSell()) return notReady(); Object.assign(d, body, {id, currency: 'INR', available: body.available ?? d.available, status: body.status || d.status}); })],
    ['DELETE', `${K}/menu-items/:id`, ({params: [id]}) => { const s = S(); s.dishes = s.dishes.filter(d => d.id !== id); return null; }],
    ['PATCH', `${K}/menu-items/:id/availability`, ({params: [id], body}) => withDish(id, d => { if (body.available && !canSell()) return notReady(); d.available = body.available; })],
    ['POST', `${K}/menu-items/:id/images`, ({params: [id], query}) => {
      let saved;
      const result = withDish(id, d => { saved = {...image(id, 1, 'all.jpg', d.images.length), id: fresh(S(), '5'), primary: false, createdAt: iso()}; if (query.get('primary') === 'true') d.images.forEach(i => { i.primary = false; }); saved.primary = query.get('primary') === 'true'; d.images.push(saved); oneCover(d); });
      return result.__status ? result : saved;
    }],
    ['PUT', `${K}/menu-items/:id/images/:image/primary`, ({params: [id, imageId]}) => withDish(id, d => d.images.forEach(i => { i.primary = i.id === imageId; }))],
    ['DELETE', `${K}/menu-items/:id/images/:image`, ({params: [id, imageId]}) => withDish(id, d => { d.images = d.images.filter(i => i.id !== imageId); oneCover(d); })],

    // Orders
    ['GET', O, () => newestFirst(S().orders).slice(0, 200)],
    ['GET', `${O}/page`, ({query}) => {
      const wanted = query.get('status');
      const p = pageOf(newestFirst(S().orders).filter(o => !wanted || o.status === wanted), query, 20);
      return {orders: p.rows, nextCursor: p.nextCursor, hasMore: p.hasMore};
    }],
    ['GET', `${O}/:id`, ({params: [id]}) => { const o = S().orders.find(x => x.id === id); return o ? viewOrder(o) : missing('ORDER'); }],
    ['POST', `${O}/:id/accept`, ({params: [id], body}) => moveOrder(id, ['CHEF_ACCEPTANCE_PENDING'], 'CHEF_ACCEPTED', {prepTimeMinutes: body.prepTimeMinutes, chefResponseNote: body.note || null, chefAcceptance: undefined})],
    ['POST', `${O}/:id/reject`, ({params: [id], body}) => moveOrder(id, ['CHEF_ACCEPTANCE_PENDING'], 'CHEF_REJECTED', {chefResponseNote: body.reason || null, chefAcceptance: {requestedAt: iso(-1), expiresAt: iso(4), lastChanceAt: null, rejectionCode: 'CHEF_DECLINED'}})],
    ['POST', `${O}/:id/ready-for-pickup`, ({params: [id]}) => moveOrder(id, ['CHEF_ACCEPTED', 'PREPARING'], 'READY_FOR_PICKUP', {chefHandedOverAt: null, deliveryPartner: partner(8)})],
    ['POST', `${O}/:id/handed-over`, ({params: [id]}) => moveOrder(id, ['READY_FOR_PICKUP'], null, {chefHandedOverAt: iso()})],
    ['GET', '/api/v1/chef/scheduled-orders', ({query}) => {
      const rows = S().scheduled.filter(r => (!query.get('responseStatus') || r.responseStatus === query.get('responseStatus')) && (!query.get('scheduleStatus') || r.scheduleStatus === query.get('scheduleStatus')));
      const p = pageOf(rows, query, 20);
      return {items: p.rows, nextCursor: p.nextCursor, hasMore: p.hasMore};
    }],
    ['PUT', '/api/v1/chef/scheduled-orders/:request/orders/:order/response', ({params: [requestId, orderId], body}) => {
      const r = S().scheduled.find(x => x.scheduleRequestId === requestId && x.orderId === orderId);
      if (!r) return missing('SCHEDULE_REQUEST');
      if (r.responseStatus !== 'PENDING' || r.responseVersion !== body.expectedVersion) return err(409, 'SCHEDULE_RESPONSE_CONFLICT', 'This request was already answered.');
      Object.assign(r, {responseStatus: body.action === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED', scheduleStatus: body.action === 'ACCEPT' ? 'CONFIRMED' : 'REJECTED', responseNote: body.responseNote, responseVersion: r.responseVersion + 1, respondedAt: iso()});
      return {orderId, kitchenId: own, status: r.responseStatus, paymentGate: r.paymentGate, responseNote: r.responseNote, version: r.responseVersion, respondedAt: r.respondedAt};
    }],

    // Money
    ['GET', '/api/v1/chef/earnings', ({query}) => S().earnings.slice(0, Number(query.get('limit') || 100))],
    ['GET', '/api/v1/chef/finance/balance', () => balance(S())],
    ['POST', '/api/v1/chef/finance/withdrawals', ({body}) => {
      const s = S(), b = balance(s);
      if (b.manualRequestUsedToday) return err(429, 'MANUAL_WITHDRAWAL_USED', 'You can withdraw once a day.');
      if (!Number(b.available) || b.available !== body.expectedAvailableAmount) return err(409, 'BALANCE_CHANGED', 'Your balance changed.');
      const payout = {id: fresh(s, 'e'), amount: b.available, mode: 'MANUAL', status: 'RESERVED', providerStatus: null, transferReference: null, createdAt: iso(), payoutChannel: 'RAZORPAYX'};
      s.payouts.unshift(payout);
      s.withdrew = true;
      return payout;
    }],
    ['GET', '/api/v1/chef/finance/refund-deductions', () => (true ? {total: '0.00', owed: '0.00', items: []} : {total: worst() ? '1234567.50' : '340.00', owed: worst() ? '234567.50' : '120.00', items: [1, 2].map(n => ({orderId: oid(1001 + n), amount: worst() ? '617283.75' : '170.00'}))})],

    // Reviews
    ['GET', '/api/v1/chef/reviews', ({query}) => {
      const p = pageOf(S().reviews.filter(r => !query.get('kitchenId') || r.kitchenId === query.get('kitchenId')), query, 20);
      return {items: p.rows, nextCursor: p.nextCursor, hasMore: p.hasMore};
    }],
    ['GET', '/api/v1/chef/reviews/kitchens/:id/summary', ({params: [id]}) => {
      const rows = S().reviews.filter(r => r.kitchenId === id);
      return {
        kitchenId: id, reviewCount: rows.length, overallAverage: average(rows, 'overallRating'), foodTasteAverage: average(rows, 'foodTasteRating'), portionValueAverage: average(rows, 'portionValueRating'), packagingAverage: average(rows, 'packagingRating'),
        accuracyAverage: average(rows, 'accuracyRating'), chefPreparationAverage: average(rows, 'chefPreparationRating'), deliveryAverage: average(rows, 'deliveryRating'),
      };
    }],

    // Meal plans
    ['GET', P, () => S().plans],
    ['POST', P, ({body}) => {
      const s = S(), id = fresh(s, '8');
      const plan = {...body, id, planCode: `PLAN-${s.next}`, status: 'DRAFT', reviewReason: null, submittedAt: null, reviewedAt: null, imageUrl: null, acceptingSubscribers: true, activeSubscriberCount: 0, createdAt: iso(), updatedAt: iso()};
      s.plans.unshift(plan);
      return plan;
    }],
    ['PUT', `${P}/:id`, ({params: [id], body}) => withPlan(id, p => { Object.assign(p, body); })],
    ['PATCH', `${P}/:id/accepting-subscribers`, ({params: [id], body}) => withPlan(id, p => { p.acceptingSubscribers = body.acceptingSubscribers; })],
    ['PUT', `${P}/:id/image`, ({params: [id]}) => withPlan(id, p => { p.imageUrl = '/api/v1/qa-image/local-chef-specials.jpg'; })],
    ['GET', `${P}/:id/schedule`, ({params: [id]}) => S().schedules[id] || missing('PLAN_SCHEDULE')],
    ['PUT', `${P}/:id/schedule`, ({params: [id], body}) => {
      const s = S(), old = s.schedules[id];
      const items = body.items.map(item => { const d = s.dishes.find(x => x.id === item.menuItemId) || {}; return {...item, id: fresh(s, '8'), menuItemName: d.itemName || null, menuItemCategory: d.category || null, menuItemFoodType: d.foodType || null, menuItemPrice: d.price ?? null, menuItemCurrency: d.id ? 'INR' : null}; });
      return (s.schedules[id] = {...schedule(id, items, body.recurrenceType), timezone: body.timezone, generationLeadHours: body.generationLeadHours, version: old ? old.version + 1 : 1, status: 'DRAFT', updatedAt: iso(), activatedAt: null});
    }],
    ['POST', `${P}/:id/submit`, ({params: [id]}) => withPlan(id, p => { if (!S().schedules[id]) return err(409, 'PLAN_SCHEDULE_REQUIRED', 'Add the weekly menu first.'); Object.assign(p, {status: 'PENDING_APPROVAL', submittedAt: iso(), reviewReason: null}); })],
    // Plan photos: the app only loads https links or paths under /api/, so they are served from here.
    ['GET', '/api/v1/qa-image/:file', ({params: [file]}) => fs.readFileSync(path.join(__dirname, 'img', path.basename(file)))],
    ['GET', C, () => S().capacity],
    ['PUT', `${C}/rules/slots`, ({body: {reason, ...b}}) => upsert(S().capacity.slotRules, r => r.isoDayOfWeek === b.isoDayOfWeek && r.mealSlotCode === b.mealSlotCode, old => ({...(old || rule(S().next++ + 1000, {})), ...b, recurringAvailableUnits: b.subscriptionCapacityUnits - (old ? old.recurringReservedUnits : 0), recurringDeficitUnits: Math.max(0, (old ? old.recurringReservedUnits : 0) - b.subscriptionCapacityUnits), version: old ? old.version + 1 : 1, updatedAt: iso()}))],
    ['PUT', `${C}/rules/menu-items`, ({body: {reason, ...b}}) => upsert(S().capacity.menuItemRules, r => r.menuItemId === b.menuItemId && r.isoDayOfWeek === b.isoDayOfWeek && r.mealSlotCode === b.mealSlotCode, old => ({...(old || rule(S().next++ + 1000, {})), ...b, recurringAvailableUnits: b.maxSubscriptionUnits - (old ? old.recurringReservedUnits : 0), version: old ? old.version + 1 : 1, updatedAt: iso()}))],
    ['PUT', `${C}/overrides/slots`, ({body: b}) => upsert(S().capacity.dateOverrides, r => r.serviceDate === b.serviceDate && r.mealSlotCode === b.mealSlotCode, old => ({...(old || held(S().next++ + 1000, {})), ...b, updatedAt: iso()}))],
    ['PUT', `${C}/overrides/menu-items`, ({body: b}) => upsert(S().capacity.menuItemDateOverrides, r => r.menuItemId === b.menuItemId && r.serviceDate === b.serviceDate && r.mealSlotCode === b.mealSlotCode, old => ({...(old || held(S().next++ + 1000, {})), ...b, updatedAt: iso()}))],

    // Customer-made plan requests. The list only loads while custom plans are on (config in account.js).
    ['GET', R, () => S().requests.map(requestView)],
    ['GET', `${R}/:id`, ({params: [id]}) => { const r = S().requests.find(x => x.requestId === id); return r ? requestView(r) : missing('PLAN_REQUEST'); }],
    ['POST', `${R}/:id/meals/:meal/accept`, ({params: [id, mealId]}) => withMeal(id, mealId, m => { m.status = 'ACCEPTED'; m.answerBy = null; })],
    ['POST', `${R}/:id/meals/:meal/reject`, ({params: [id, mealId]}) => withMeal(id, mealId, m => { m.status = 'REJECTED'; m.answerBy = null; })],
    // Tuesday is taken, Saturday lunch can only be swapped.
    ['GET', `${R}/:id/meals/:meal/week`, ({params: [id, mealId]}) => {
      const r = S().requests.find(x => x.requestId === id), meal = r && r.meals.find(x => x.id === mealId);
      if (!meal) return missing('PLAN_REQUEST');
      return [1, 2, 3, 4, 5, 6, 7].flatMap(d => ['BREAKFAST', 'LUNCH', 'DINNER'].map(slot => ({
        isoDayOfWeek: d, mealSlotCode: slot, state: meal.isoDayOfWeek === d && meal.mealSlotCode === slot ? 'CURRENT' : r.meals.some(x => x.isoDayOfWeek === d && x.mealSlotCode === slot) ? 'YOURS' : d === 2 ? 'TAKEN' : d === 6 && slot === 'LUNCH' ? 'SWAPPABLE' : 'FREE',
      })));
    }],
    ['POST', `${R}/:id/meals/:meal/suggest`, ({params: [id, mealId], body}) => withMeal(id, mealId, (m, r) => {
      if (r.suggested.includes(mealId)) return err(409, 'SUGGESTION_ALREADY_USED', 'You already suggested a change for this meal.');
      r.suggested.push(mealId);
      const s = S(), dish = s.dishes.find(d => d.id === body.menuItemId), swapping = body.isoDayOfWeek === 6 && body.mealSlotCode === 'LUNCH';
      const kind = swapping ? 'SWAP' : dish && body.isoDayOfWeek ? 'DISH_AND_SLOT' : dish ? 'DISH' : 'SLOT';
      m.answerBy = null;
      m.status = swapping ? 'SWAP_ASKED' : 'SUGGESTED';
      m.suggestion = {id: fresh(s, 'a'), kind, menuItemId: dish ? dish.id : null, itemName: dish ? dish.itemName : null, unitPrice: dish ? dish.price : null, isoDayOfWeek: body.isoDayOfWeek ?? null, mealSlotCode: body.mealSlotCode ?? null, swapWithMealId: swapping ? uid('a', 999) : null, note: body.note ?? null, status: swapping ? 'WAITING_OTHER_CHEF' : 'WAITING_CUSTOMER'};
    })],
    ['POST', `${R}/:id/swaps/:swap/answer`, ({params: [id, swapId], body}) => {
      const r = S().requests.find(x => x.requestId === id), q = r && r.swapQuestions.find(x => x.suggestionId === swapId);
      if (!q) return err(409, 'SWAP_ALREADY_ANSWERED', 'This swap question is closed.');
      if (body.answer === 'YES') Object.assign(r.meals.find(m => m.id === q.mealId), {isoDayOfWeek: q.toIsoDayOfWeek, mealSlotCode: q.toMealSlotCode});
      r.swapQuestions = r.swapQuestions.filter(x => x !== q);
      return requestView(r);
    }],

    // Insights
    ['GET', `${A}/chef-insights/summary`, ({query}) => {
      const days = Math.round((Date.parse(query.get('to')) - Date.parse(query.get('from'))) / 864e5) + 1, scale = empty() ? 0 : worst() ? days * 400 : days * 2;
      return {from: query.get('from'), to: query.get('to'), totals: {orders: scale, repeatCustomers: Math.floor(scale / 3), uniqueCustomers: Math.ceil(scale / 1.5)}, ordersByHour: Array.from({length: 24}, (_, h) => (h === 13 ? 4 : h === 20 ? 9 : h > 11 && h < 22 ? 2 : 0) * scale)};
    }],
    ['GET', `${A}/demand-forecast/dishes`, ({query}) => {
      const weekday = new Date(`${query.get('date')}T12:00:00Z`).getUTCDay();
      return {date: query.get('date'), dishes: S().dishes.filter(d => d.status === 'ACTIVE').map((d, i) => { const averagePortions = ((i * 3 + weekday * 2) % 9) * (worst() ? 1111 : 1) + 0.4; return {menuItemId: d.id, name: d.itemName, averagePortions, low: Math.floor(averagePortions * 0.7), high: Math.ceil(averagePortions * 1.4)}; })};
    }],
  ];
};
