// Customer browse, cart, checkout and order routes of the QA fake API. Also the chef's own dish labels and food facts.
// Toggles, set with GET /__qa?name=value (they stay until changed):
//   nearby=0|1        force "no kitchen nearby" / force kitchens in the empty scenario
//   acceptAge=<sec>   freeze the accept timer of order 1 (0-299 window, 300-329 last chance, 330+ checking)
//   delivery=<STATUS> delivery status of every order on the way (AT_DROPOFF, DELAYED, RETURNING, ...)
//   rider=0           no rider pin
//   pay=paid|failed   what the payment provider reports for the open payment (default: still pending)
//   priceUp=1         every dish costs 10 more: shows "A price or cart detail changed" on checkout
const fs = require('fs');
const path = require('path');

const MENUS = [
  // name | category | food type | price | spice | prep minutes
// The same ten dishes as DISHES in chef.js, so both sides of the app show one menu.
  ['Chicken Dum Biryani|Biryani|NON_VEG|249|SPICY|40', 'Paneer Butter Masala|Curry|VEG|199|MEDIUM|25', 'Masala Dosa|Tiffin|VEG|79.5|MEDIUM|15', 'Egg Curry|Curry|EGG|129|SPICY|20', 'Curd Rice|Rice|VEG|89|MILD|10', 'Mutton Biryani|Biryani|NON_VEG|349|SPICY|55', 'Butter Chapati (3 pcs)|Roti & Chapati|VEG|60|MILD|12', 'Gulab Jamun|Sweet Item|VEG|69|MILD|20', 'Mirchi Bajji|Snakes|VEG|49|SPICY|15', 'Egg Fried Rice|Fast Food|EGG|149|MEDIUM|18'],
  ['Hyderabadi Chicken Dum Biryani|Biryani|NON_VEG|299|SPICY|45', 'Idli Sambar|Tiffin|VEG|59|MILD|15', 'Andhra Chepala Pulusu|Curry|NON_VEG|279|SPICY|35', 'Pulihora|Rice|VEG|99|MEDIUM|15', 'Double Ka Meetha|Sweet Item|VEG|119|MILD|25', 'Egg Biryani|Biryani|EGG|199|MEDIUM|40', 'Punugulu|Snakes|VEG|49|MEDIUM|15', 'Phulka (4 pieces)|Roti & Chapati|VEG|48|MILD|10', 'Family Mutton Biryani|Biryani|NON_VEG|1299|SPICY|60', 'Paneer Kathi Roll|Fast Food|VEG|139|MEDIUM|15'],
  ['Masala Dosa|Tiffin|VEG|89|MEDIUM|15', 'Bisi Bele Bath|Rice|VEG|119|MEDIUM|20', 'Ghee Podi Idli|Tiffin|VEG|99|SPICY|15', 'Avial|Curry|VEG|149|MILD|25', 'Mangalore Buns|Snakes|VEG|55|MILD|15', 'Kesari Bath|Sweet Item|VEG|65|MILD|15', 'Egg Curry|Curry|EGG|129|MEDIUM|20', 'Set Dosa|Tiffin|VEG|85|MILD|15', 'Coconut Rice|Rice|VEG|95|MILD|15', 'Akki Roti|Roti & Chapati|VEG|70|MEDIUM|15'],
  ['Rajma Chawal|Rice|VEG|139|MEDIUM|25', 'Aloo Paratha|Roti & Chapati|VEG|79|MILD|15', 'Butter Chicken|Curry|NON_VEG|289|MEDIUM|35', 'Dal Makhani|Curry|VEG|179|MILD|30', 'Samosa (2 pieces)|Snakes|VEG|40|MEDIUM|10', 'Gajar Halwa|Sweet Item|VEG|109|MILD|20', 'Chole Bhature|Fast Food|VEG|149|MEDIUM|20', 'Egg Bhurji|Curry|EGG|99|SPICY|10', 'Lucknowi Mutton Biryani|Biryani|NON_VEG|379|MEDIUM|55', 'Missi Roti|Roti & Chapati|VEG|38|MILD|10'],
  ['Sambar Sadam|Rice|VEG|109|MEDIUM|15', 'Chettinad Chicken|Curry|NON_VEG|259|SPICY|35', 'Ven Pongal|Tiffin|VEG|75|MILD|15', 'Parotta with Salna|Roti & Chapati|NON_VEG|119|SPICY|20', 'Medu Vada|Snakes|VEG|55|MILD|10', 'Sakkarai Pongal|Sweet Item|VEG|79|MILD|20', 'Thalappakatti Biryani|Biryani|NON_VEG|269|SPICY|45', 'Kothu Parotta|Fast Food|EGG|139|SPICY|15', 'Lemon Rice|Rice|VEG|85|MEDIUM|10', 'Meen Kuzhambu|Curry|NON_VEG|249|SPICY|30'],
  ['Poha|Tiffin|VEG|49|MILD|10', 'Misal Pav|Fast Food|VEG|99|SPICY|15', 'Puran Poli|Sweet Item|VEG|60|MILD|20', 'Bharli Vangi|Curry|VEG|139|MEDIUM|25', 'Sabudana Vada|Snakes|VEG|69|MILD|15', 'Thalipeeth|Roti & Chapati|VEG|65|MEDIUM|15', 'Kolhapuri Chicken|Curry|NON_VEG|249|SPICY|35', 'Masale Bhat|Rice|VEG|119|MEDIUM|25', 'Tarri Egg|Curry|EGG|119|SPICY|20', 'Vada Pav|Fast Food|VEG|35|MEDIUM|10'],
  ['Kerala Fish Curry Meals|Rice|NON_VEG|219|MEDIUM|30', 'Appam with Stew|Tiffin|VEG|129|MILD|20', 'Malabar Biryani|Biryani|NON_VEG|259|MEDIUM|45', 'Puttu Kadala|Tiffin|VEG|89|MEDIUM|20', 'Pazham Pori|Snakes|VEG|45|MILD|10', 'Ada Pradhaman|Sweet Item|VEG|99|MILD|25', 'Beetroot Pachadi|Curry|VEG|79|MILD|15', 'Kerala Parotta|Roti & Chapati|VEG|40|MILD|15', 'Egg Roast|Curry|EGG|109|SPICY|20', 'Chicken Puffs|Fast Food|NON_VEG|49|MEDIUM|10'],
  ['Millet Khichdi|Rice|VEG|99|MILD|20', 'Bajra Rotla|Roti & Chapati|VEG|45|MILD|15', 'Undhiyu|Curry|VEG|159|MEDIUM|30', 'Thepla|Roti & Chapati|VEG|50|MILD|10', 'Dhokla|Snakes|VEG|69|MILD|15', 'Handvo|Snakes|VEG|79|MEDIUM|25', 'Basundi|Sweet Item|VEG|89|MILD|20', 'Dabeli|Fast Food|VEG|45|MEDIUM|10', 'Egg Khichdi|Rice|EGG|119|MEDIUM|20', 'Patra|Snakes|VEG|59|MEDIUM|15'],
];
const IMAGE = {Biryani: 'biriyani.jpg', Curry: 'curry.jpg', Tiffin: 'tiffin.jpg', Snakes: 'snakes.jpg', 'Roti & Chapati': 'roti-chapati.jpg', 'Sweet Item': 'sweet-item.jpg', Rice: 'rice.jpg', 'Fast Food': 'fast-food.jpg'};
// state = cooking state; km = distance from the customer.
const KITCHENS = [
  {name: "Asha's Home Kitchen", area: 'Kukatpally', km: 0.35, state: 'COOKING_NOW', avatar: 1, photos: [1, 2], text: 'Andhra home food, cooked fresh every day.'},
  {name: 'Amma Vanta', area: 'KPHB Colony', km: 1.2, state: 'COOKING_NOW', avatar: 2, photos: [2, 1], text: 'Dum biryani on weekends, simple Andhra meals every day.'},
  {name: 'Udupi Aaharam', area: 'Moosapet', km: 2.4, state: 'COOKING_LATER_TODAY', avatar: 3, photos: [1], text: 'Pure vegetarian tiffins from an Udupi family.'},
  {name: 'Dilli Rasoi', area: 'Miyapur', km: 3.8, state: 'NOT_TODAY', avatar: 1, photos: [], text: 'Punjabi home food with less oil.'},
  {name: 'Chettinad Samayal', area: 'Nizampet', km: 5.1, state: 'COOKING_NOW', avatar: 0, photos: [2], text: 'Freshly ground masala, no colours added.'},
  {name: 'Aai Cha Swayampak', area: 'Bachupally', km: 6.7, state: 'COOKING_NOW', avatar: 2, photos: [1], text: 'Maharashtrian breakfasts and thalis.'},
  {name: 'Malabar Ruchi', area: 'Madhapur', km: 8.2, state: 'PAUSED', avatar: 3, photos: [2, 1], text: 'Kerala meals with fish from the morning market.'},
  {name: 'Kathiyawadi Rasodu', area: 'Gachibowli', km: 9.9, state: 'NOT_ACCEPTING', avatar: 0, photos: [], text: null},
];
const SAVED_STATE = {COOKING_NOW: 'AVAILABLE_NOW', COOKING_LATER_TODAY: 'COOKING_LATER_TODAY', NOT_TODAY: 'NOT_TODAY', PAUSED: 'PAUSED', NOT_ACCEPTING: 'KITCHEN_NOT_ACCEPTING'};
const HOME = {latitude: 17.4948, longitude: 78.3996};
const ALLERGENS = ['MILK', 'GLUTEN_CEREALS', 'PEANUTS', 'TREE_NUTS', 'EGGS', 'FISH', 'CRUSTACEANS', 'MOLLUSCS', 'SOY', 'SESAME', 'MUSTARD', 'CELERY', 'LUPIN', 'SULPHITES'];
const CUISINES = [
  ['south-indian', 'South Indian'], ['andhra', 'Andhra', 'south-indian'], ['telangana', 'Telangana', 'south-indian'], ['rayalaseema', 'Rayalaseema', 'andhra'], ['karnataka', 'Karnataka', 'south-indian'], ['udupi', 'Udupi', 'karnataka'],
  ['tamil', 'Tamil', 'south-indian'], ['chettinad', 'Chettinad', 'tamil'], ['kerala', 'Kerala', 'south-indian'], ['malabar', 'Malabar', 'kerala'], ['north-indian', 'North Indian'], ['punjabi', 'Punjabi', 'north-indian'],
  ['awadhi', 'Awadhi', 'north-indian'], ['maharashtrian', 'Maharashtrian'], ['kolhapuri', 'Kolhapuri', 'maharashtrian'], ['gujarati', 'Gujarati'], ['kathiyawadi', 'Kathiyawadi', 'gujarati'], ['bengali', 'Bengali'], ['hyderabadi', 'Hyderabadi', 'telangana'], ['indo-chinese', 'Indo-Chinese'],
];
const DIETS = [['vegan', 'Vegan'], ['jain', 'Jain'], ['no-onion-garlic', 'No onion, no garlic'], ['gluten-free', 'Gluten free'], ['high-protein', 'High protein'], ['diabetic-friendly', 'Diabetic friendly']];
const KITCHEN_CUISINES = [['andhra', 'hyderabadi'], ['hyderabadi', 'andhra'], ['udupi'], ['punjabi', 'awadhi'], ['chettinad'], ['maharashtrian', 'kolhapuri'], ['malabar'], ['kathiyawadi']];
const FEATURES = ['taxonomy', 'food-facts', 'kitchen-capacity', 'saved-feed', 'food-lists', 'group-orders', 'personalized', 'taste-data', 'chef-insights', 'demand-forecast', 'my-data', 'trust', 'promotions'];
const LONG_NAMES = ['Hyderabadi Special Gongura Mamsam Dum Biryani with Mirchi Salan', 'Pulihorachintapandukarivepakupachimirapakayapopudinusuluannam', 'Grandmother’s Slow Cooked Natukodi Pulusu with Ragi Sangati Set'];
const LONG_KITCHENS = ['Sri Venkateswara Lakshmi Narasimha Traditional Home Kitchen', 'Annapoornagruhabhojanasampradayavantashaalakukatpallykendram'];
const LONG_ADDRESS = 'Flat 1204, Tower C-2, Sri Lakshmi Narasimha Residency Gated Community Phase 3, Opposite Rythu Bazaar, Behind Government Junior College Playground, Old Mumbai Highway Service Road';
const LONG_TEXT = 'The food reached us hot and tasted exactly like home, but the packing leaked a little on one side and the gravy had soaked into the rice by the time we opened it. ';
const LONG_WORD = 'Superdeliciousfingerlickinghomemadeauthenticamazingfoodexperience ';
const REVIEW_TEXTS = ['Tastes just like home. The rice was soft and the curry was not oily at all.', null, 'Good food, small portion.', 'Biryani was excellent! Packed well and came hot. Will order again this weekend for my parents.', 'Too spicy for the kids.', 'బాగుంది! చాలా రుచిగా ఉంది.'];
const REVIEW_TAGS = [['TASTY', 'Tasty', 'FOOD_TASTE'], ['FRESH', 'Fresh', 'FOOD_TASTE'], ['HOME_STYLE', 'Home style', 'FOOD_TASTE'], ['GOOD_PORTION', 'Good portion', 'PORTION_VALUE'], ['WELL_PACKED', 'Well packed', 'PACKAGING'], ['RIGHT_ORDER', 'Right order', 'ACCURACY'], ['ON_TIME', 'On time', 'DELIVERY'], ['TOO_SPICY', 'Too spicy', 'FOOD_TASTE'], ['TOO_OILY', 'Too oily', 'FOOD_TASTE']];
const DELIVERY_CHAIN = ['PENDING', 'SEARCHING', 'COURIER_ASSIGNED', 'COURIER_TO_PICKUP', 'AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'AT_DROPOFF', 'DELIVERED'];
const NEW_ORDER_STAGES = ['CHEF_ACCEPTANCE_PENDING', 'CHEF_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const ROUTE = require('./road.json');
// Where the server draws the kitchen: 100 m from the start of the road.
const KITCHEN_PIN = {latitude: ROUTE[0][0] + 0.0006, longitude: ROUTE[0][1] - 0.0007};

/** Google encoded polyline, precision 5. */
function encodePolyline(points, scale = 1e5) {
  let last = [0, 0];
  return points.map(point => {
    const now = point.map(value => Math.round(value * scale));
    const text = now.map((value, i) => {
      let n = value - last[i];
      n = n < 0 ? ~(n << 1) : n << 1;
      let out = '';
      while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
      return out + String.fromCharCode(n + 63);
    }).join('');
    last = now;
    return text;
  }).join('');
}

/** A one-page PDF with a correct cross-reference table. */
function pdf(line) {
  const stream = `BT /F1 18 Tf 60 760 Td (${line}) Tj ET`;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj${body}endobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

module.exports = ctx => {
  const {ids, iso, err} = ctx;
  const worst = () => ctx.scenario === 'worst';
  const empty = () => ctx.scenario === 'empty';
  const nearby = () => (ctx.nearby ? ctx.nearby === '1' : !empty());
  const long = max => (LONG_TEXT.repeat(8) + LONG_WORD.repeat(4) + LONG_TEXT.repeat(8)).slice(0, max).trim();
  const paise = rupees => Math.round(rupees * 100);

  // ---- catalog -------------------------------------------------------------------------------------------------
  const indexOf = (make, id, max) => { for (let n = 1; n <= max; n++) if (make(n) === id) return n; return 0; };
  const kitchen = k => {
    const base = KITCHENS[k - 1];
    if (!base) return null;
    const angle = k * 0.8;
    return {
      ...base, k, id: ids.kitchen(k),
      name: worst() ? LONG_KITCHENS[k % 2] : base.name,
      // Kitchen 8 has no display name.
      displayName: k === 8 ? null : worst() ? LONG_KITCHENS[k % 2] : base.name,
      description: base.text && worst() ? long(900) : base.text,
      areaName: k === 8 ? null : worst() ? 'Sri Lakshmi Narasimha Swamy Nagar Housing Board Colony Phase 15' : base.area,
      latitude: +(HOME.latitude + (base.km / 111) * Math.sin(angle)).toFixed(6),
      longitude: +(HOME.longitude + (base.km / 106) * Math.cos(angle)).toFixed(6),
      chefPhotoUrl: base.avatar ? `https://craves.in/media/public/chef-avatars/chef-avatar-0${base.avatar}.jpg` : null,
      kitchenPhotoUrls: base.photos.map(n => ctx.img(`craves-demo-kitchen-${n}.jpg`)),
    };
  };
  const dish = n => {
    const k = Math.ceil(n / 10);
    const row = MENUS[k - 1] && MENUS[k - 1][(n - 1) % 10];
    if (!row) return null;
    const [name, category, foodType, price, spiceLevel, prep] = row.split('|');
    const bare = n === 14; // every optional field missing
    const costly = worst() ? {1: 1234567.5, 2: 123456.75}[n % 10] : undefined;
    return {
      n, k, id: ids.dish(n), kitchenId: ids.kitchen(k), kitchen: kitchen(k), category, foodType,
      name: worst() && n % 10 < 4 ? LONG_NAMES[n % 3] : name,
      description: bare ? null : worst() ? long(600) : `${name}, cooked fresh after you order. Home style, with less oil.`,
      price: (costly ?? Number(price)) + (ctx.priceUp === '1' ? 10 : 0),
      servesCount: bare ? null : worst() ? 100 : 1 + (n % 3),
      prep: bare ? null : worst() ? 1440 : Number(prep),
      spiceLevel: bare ? null : spiceLevel,
      // 6 and 15 are sold out, 9 and 10 are not published; kitchen 8 cooks one dish only.
      available: ![6, 9, 10, 15].includes(n) && !(k === 8 && n > 71),
      image: [5, 13, 71].includes(n) ? null : ctx.img(IMAGE[category]),
    };
  };
  const dishById = id => dish(indexOf(ids.dish, id, 80));
  const kitchenById = id => kitchen(indexOf(ids.kitchen, id, 8));
  const allDishes = () => Array.from({length: 80}, (_, i) => dish(i + 1));
  const menuOf = k => allDishes().filter(d => d.k === k && d.available);

  const menuItem = d => ({
    id: d.id, kitchenId: d.kitchenId, itemName: d.name, description: d.description, category: d.category, foodType: d.foodType, price: d.price, currency: 'INR',
    servesCount: d.servesCount, preparationTimeMinutes: d.prep, spiceLevel: d.spiceLevel, unitPackageWeightGrams: 450, thermoboxRequired: false, available: d.available, status: 'ACTIVE',
    // Dish 11 has a gallery.
    images: d.image ? (d.n === 11 ? [d.image, ctx.img('rice.jpg'), ctx.img('curry.jpg')] : [d.image]).map((publicUrl, i) => ({id: ids.image(d.n * 10 + i), menuItemId: d.id, publicUrl, sortOrder: i, primary: i === 0})) : [],
  });
  // Offline kitchens (25 Dec): live = the availability route's own answer; kitchen 4 is closed by its chef.
  const isLive = k => ctx.all !== 'closed' && k.state === 'COOKING_NOW';
  const publicKitchen = k => ({
    id: k.id, kitchenName: k.name, displayName: k.displayName, description: k.description, areaName: k.areaName, city: 'Hyderabad', state: 'Telangana', status: k.k === 4 ? 'INACTIVE' : 'ACTIVE',
    latitude: k.latitude, longitude: k.longitude, createdAt: iso(-60 * 24 * 40 * k.k), chefPhotoUrl: k.chefPhotoUrl, kitchenPhotoUrls: k.kitchenPhotoUrls, fssaiNumber: '10023456789012',
  });
  const pageOf = (rows, query) => {
    const page = Number(query.get('page') || 0);
    const size = Number(query.get('size') || 20);
    return {
      latitude: Number(query.get('latitude')), longitude: Number(query.get('longitude')), radiusMeters: Number(query.get('radiusMeters')),
      page: {page, size, totalElements: rows.length, totalPages: Math.ceil(rows.length / size), hasNext: (page + 1) * size < rows.length},
      rows: rows.slice(page * size, (page + 1) * size),
    };
  };
  /** Nearby dishes that match the filters of the request, in the order asked for. */
  const search = query => {
    const text = (query.get('query') || '').toLowerCase();
    const is = (key, value) => !query.get(key) || query.get(key) === value;
    const most = (key, value) => !query.get(key) || (value !== null && value <= Number(query.get(key)));
    const rows = !nearby() ? [] : allDishes().filter(d => d.available
      && d.kitchen.km * 1000 <= Number(query.get('radiusMeters') || 50000)
      && is('category', d.category) && is('foodType', d.foodType) && is('spiceLevel', d.spiceLevel)
      && d.price >= Number(query.get('minPrice') || 0) && most('maxPrice', d.price) && most('maxPreparationTimeMinutes', d.prep)
      && (!text || `${d.name} ${d.category} ${d.kitchen.name}`.toLowerCase().includes(text)));
    const by = {PRICE_ASC: (a, b) => a.price - b.price, PRICE_DESC: (a, b) => b.price - a.price, PREPARATION_TIME_ASC: (a, b) => (a.prep ?? 1e9) - (b.prep ?? 1e9), NAME_ASC: (a, b) => a.name.localeCompare(b.name)}[query.get('sort')];
    return rows.sort(by || ((a, b) => a.kitchen.km - b.kitchen.km));
  };

  // ---- state, one per scenario, made on first use; /__qa?reset=1 clears it -------------------------------------------
  const state = () => {
    const key = `browse:${ctx.scenario}`;
    if (!ctx.state[key]) ctx.state[key] = fresh();
    return ctx.state[key];
  };
  const line = (d, quantity) => ({id: ids.misc(1000 + d.n), menuItemId: d.id, quantity, createdAt: iso(0), updatedAt: iso(0)});
  const saved = (list, make, key) => new Map(list.map((n, i) => [make(n), {[key]: make(n), createdAt: iso(-600 * (i + 1))}]));
  function fresh() {
    const none = empty();
    return {
      t0: Date.now(),
      cart: none ? [] : [line(dish(2), 1), line(dish(7), 2)],
      checkouts: new Map(), operations: new Map(), payments: new Map(), schedules: new Map(), documents: new Map(),
      placed: [], alerts: new Set(), helpful: new Set(), reports: new Set(), watches: new Map(), labels: new Map(), facts: new Map(), load: null,
      // 15 sold out, 31 not today, 61 paused, 999 no longer listed.
      favorites: none ? new Map() : saved([11, 15, 21, 13, 31, 61, 72, 999], ids.dish, 'menuItemId'),
      favoriteChefs: none ? new Map() : saved([2, 5, 99], ids.otherChefIdentity, 'chefIdentityId'),
      favoriteKitchens: none ? new Map() : saved([2, 3, 4, 7, 8], ids.kitchen, 'kitchenId'),
      reviews: none ? [] : [review(7, 2, 5, 'PUBLISHED'), review(101, 5, 4, 'PENDING_MODERATION'), review(102, 6, 2, 'HIDDEN'), review(103, 1, 1, 'REJECTED')],
      consent: {personalization: !none, productAnalytics: !none},
      lists: none ? [] : [
        {id: ids.misc(3001), name: worst() ? 'Weekday lunches for the whole family and guests from Vizag!!' : 'Weekday lunch', version: 1, items: [11, 12, 15, 999].map(ids.dish)},
        {id: ids.misc(3002), name: 'Party food', version: 1, items: []},
      ],
      groups: none ? [] : [group(1, true, 'OPEN'), group(2, false, 'LOCKED')],
    };
  }

  // ---- cart ----------------------------------------------------------------------------------------------------
  const lines = cart => cart.map(item => ({item, d: dishById(item.menuItemId)}));
  const subtotal = cart => lines(cart).reduce((sum, {item, d}) => sum + paise(d.price) * item.quantity, 0);
  const cartView = () => {
    const {cart} = state();
    return {
      id: ids.misc(1), currency: 'INR', totals: {currency: 'INR', foodSubtotal: subtotal(cart) / 100},
      items: lines(cart).map(({item, d}) => ({
        ...item, kitchenId: d.kitchenId, itemName: d.name, kitchenName: d.kitchen.name, unitPrice: d.price, currency: 'INR', lineTotal: (paise(d.price) * item.quantity) / 100,
        imageUrl: d.image, foodType: d.foodType, servesCount: d.servesCount, spiceLevel: d.spiceLevel,
      })),
    };
  };
  const changed = expected => {
    const mine = item => `${item.id}:${item.quantity}:${item.updatedAt}`;
    return !expected || expected.items.map(mine).sort().join() !== state().cart.map(mine).sort().join();
  };
  const cartChanged = () => err(409, 'CART_CHANGED', 'Your cart changed. Refresh it and try again.');
  const add = (menuItemId, quantity) => {
    const d = dishById(menuItemId);
    if (!d) return err(404, 'MENU_ITEM_NOT_FOUND', 'This dish is no longer listed.');
    if (!d.available) return err(409, 'MENU_ITEM_UNAVAILABLE', 'This dish is sold out.');
    if (!isLive(d.kitchen)) return err(409, 'KITCHEN_OFFLINE', 'This kitchen is not available right now.');
    const {cart} = state();
    const known = cart.find(item => item.menuItemId === menuItemId);
    if (known) Object.assign(known, {quantity: Math.min(100, known.quantity + quantity), updatedAt: iso(0)});
    else cart.push(line(d, quantity));
    return null;
  };
  const refill = wanted => {
    const before = state().cart;
    state().cart = [];
    for (const [menuItemId, quantity] of wanted) {
      const problem = add(menuItemId, quantity);
      if (problem) { state().cart = before; return problem; }
    }
    return cartView();
  };
  const reorder = orderId => {
    const order = orders().find(item => item.id === orderId);
    return order ? refill(order.items.map(item => [item.menuItemId, item.quantity])) : err(404, 'ORDER_NOT_FOUND', 'This order could not be found.');
  };

  // ---- coupons -------------------------------------------------------------------------------------------------
  const COUPONS = [
    {id: 1, code: 'WELCOME50', title: 'Flat ₹50 off', kind: 'FLAT', flatPaise: 5000, minOrderPaise: 19900},
    {id: 2, code: 'CRAVES20', title: '20% off home food', kind: 'PERCENT', percentOff: 20, maxDiscountPaise: 10000, minOrderPaise: 29900},
    {id: 3, code: null, title: 'Craves offer, no code needed', kind: 'FLAT', flatPaise: 2000, minOrderPaise: 9900},
    {id: 4, code: 'FEAST150', title: 'Flat ₹150 off big orders', kind: 'FLAT', flatPaise: 15000, minOrderPaise: 99900},
    {id: 5, code: 'MEGA500', title: 'Flat ₹500 off party orders', kind: 'FLAT', flatPaise: 50000, minOrderPaise: 999900},
    {id: 6, code: 'FIRSTBITE', title: 'First order: ₹100 off', kind: 'FLAT', flatPaise: 10000, newCustomersOnly: true, locked: 'PROMO_NEW_CUSTOMERS_ONLY'},
    {id: 7, code: 'LUNCH30', title: 'Lunch hour: 30% off', kind: 'PERCENT', percentOff: 30, maxDiscountPaise: 7500, fromTimeIst: '12:00', untilTimeIst: '14:30', locked: 'PROMO_NOT_NOW'},
    {id: 8, code: 'WEEKEND', title: 'Weekend treat', kind: 'PERCENT', percentOff: 15, daysOfWeek: ['SATURDAY', 'SUNDAY'], locked: 'PROMO_NOT_TODAY'},
    {id: 9, code: 'UPI40', title: '₹40 off with UPI', kind: 'FLAT', flatPaise: 4000, paymentMethods: ['UPI'], upiApps: ['PHONEPE', 'GPAY'], locked: 'PROMO_PAYMENT_NEEDED'},
    {id: 10, code: 'FREEDEL', title: 'Free delivery', kind: 'FREE_DELIVERY', maxDiscountPaise: 4000, locked: 'PROMO_NO_DELIVERY_FEE'},
    {id: 11, code: 'BUY2GET1', title: 'Buy 2 idli, get 1 free', kind: 'BUY_X_GET_Y', buyQuantity: 2, freeQuantity: 1, locked: 'PROMO_ADD_MORE_ITEMS'},
    {id: 12, code: 'SECRET10', title: 'Secret: 10% off', kind: 'PERCENT', percentOff: 10, minOrderPaise: 0, hidden: true},
  ];
  const offersFor = (total, code) => COUPONS.filter(coupon => (!coupon.hidden || coupon.code === code) && total > 0).map(coupon => {
    const {id, kind, locked, hidden, ...rest} = coupon;
    const addMorePaise = Math.max(0, (rest.minOrderPaise || 0) - total);
    const off = kind === 'PERCENT' ? Math.floor((total * rest.percentOff) / 100) : rest.flatPaise || 0;
    const wins = !locked && !addMorePaise;
    return {
      state: locked ? 'LOCKED' : addMorePaise ? 'ADD_MORE' : 'APPLICABLE', lockedReason: locked || null, addMorePaise: String(addMorePaise),
      discountPaise: String(wins ? Math.min(off, rest.maxDiscountPaise || off, total) : 0),
      offer: {
        ...rest, id: ids.misc(4000 + id), discountKind: kind, endsAt: iso(60 * 24 * (id + 1)),
        title: worst() ? `${rest.title} for every Telugu family celebrating Sankranti together at home this year`.slice(0, 80) : rest.title,
        description: worst() ? long(300) : 'One use for each customer. Craves can end this offer at any time.',
      },
    };
  }).sort((a, b) => b.discountPaise - a.discountPaise);

  // ---- checkout and payment --------------------------------------------------------------------------------------
  const checkoutView = checkout => {
    const {food, tax, platform, delivery} = checkout;
    return {
      id: checkout.id, customerIdentityId: ids.identity, status: checkout.status, currency: 'INR', foodSubtotal: food / 100, platformFee: platform / 100, taxAmount: tax / 100, deliveryFee: delivery / 100,
      grandTotal: (food + tax + platform + delivery) / 100, chargePolicyId: '20000000-0000-0000-0000-000000000001', deliveryAddressId: checkout.addressId, deliveryAddress: {...addressSnapshot(), sourceAddressId: checkout.addressId},
      orders: [{id: checkout.orderId, checkoutId: checkout.id, status: checkout.status === 'PAID' ? 'CHEF_ACCEPTANCE_PENDING' : 'PAYMENT_PENDING'}], createdAt: checkout.createdAt,
    };
  };
  const checkoutOut = id => { const checkout = state().checkouts.get(id); return checkout ? checkoutView(checkout) : err(404, 'CHECKOUT_NOT_FOUND', 'This checkout could not be found.'); };
  const fees = food => ({food, tax: Math.round(food * 0.05), platform: worst() ? 999 : 0, delivery: worst() ? 123450 : 3500});
  const createCheckout = ({params: [operationId], body}) => {
    const s = state();
    if (!s.operations.has(operationId)) {
      if (!s.cart.length) return err(409, 'CART_EMPTY', 'Your cart is empty.');
      if (changed(body.expectedCart)) return cartChanged();
      if (!isLive(dishById(s.cart[0].menuItemId).kitchen)) return err(409, 'KITCHEN_OFFLINE', 'This kitchen is not available right now.');
      const food = subtotal(s.cart);
      let discount = 0;
      if (body.promotion) {
        const offer = offersFor(food, body.promotion.code).find(item => item.offer.code === (body.promotion.code || null));
        if (!offer || offer.state !== 'APPLICABLE') return err(422, 'PROMOTION_NOT_APPLICABLE', 'This coupon cannot be used.');
        discount = Number(offer.discountPaise);
      }
      const n = s.checkouts.size + 1;
      const id = ids.misc(2000 + n);
      s.checkouts.set(id, {id, orderId: ids.order(200 + n), status: 'PAYMENT_PENDING', addressId: body.deliveryAddressId, ...fees(food), discount, lines: lines(s.cart).map(({item, d}) => [d.n, item.quantity]), createdAt: iso(0)});
      s.operations.set(operationId, id);
      s.cart = []; // the real server empties the cart here too
    }
    return {operationId, checkoutId: s.operations.get(operationId), status: 'SUCCEEDED'};
  };
  /** Applies what the provider reports (toggle pay=) or a signed success to the payment and its checkout. */
  const settle = (payment, signed) => {
    const status = signed || ctx.pay === 'paid' ? 'PAID' : ctx.pay === 'failed' ? 'FAILED' : payment.status;
    if (status === 'PAID' && payment.status !== 'PAID') {
      const checkout = state().checkouts.get(payment.checkoutId);
      checkout.status = 'PAID';
      const first = dish(checkout.lines[0][0]);
      state().placed.push({id: checkout.orderId, checkoutId: checkout.id, k: first.k, lines: checkout.lines, at: Date.now()});
    }
    payment.status = status;
    return payment;
  };
  const paymentView = payment => ({
    paymentOrderId: payment.id, checkoutId: payment.checkoutId, customerIdentityId: ids.identity, cravesPaymentOrderRef: `CRV-QA-${payment.n}`, provider: 'RAZORPAY', providerOrderId: `order_QA${payment.n}`,
    providerPaymentId: payment.status === 'PAID' ? `pay_QA${payment.n}` : null, checkoutKeyId: 'rzp_test_qa000000000000', paymentSessionId: null, amount: payment.amount, currency: 'INR', status: payment.status,
    providerStatus: payment.status.toLowerCase(), createdAt: payment.createdAt, updatedAt: iso(0),
  });
  const withPayment = (id, run) => { const payment = state().payments.get(id); return payment ? run(payment) : err(404, 'PAYMENT_ORDER_NOT_FOUND', 'This payment could not be found.'); };

  // ---- orders ----------------------------------------------------------------------------------------------------
  const addressSnapshot = () => ({
    sourceAddressId: ids.address(1), recipientName: worst() ? 'Venkata Satyanarayana Lakshmi Narasimha Chakravarthy Subrahmanyam' : 'Asha Rao', contactPhoneNumber: '+919876543210',
    addressLine1: worst() ? LONG_ADDRESS : 'Flat 402, Sri Sai Residency, Road No 3', addressLine2: worst() ? LONG_ADDRESS : null, landmark: worst() ? long(150) : 'Near Forum Mall',
    areaName: worst() ? 'Sri Lakshmi Narasimha Swamy Nagar Housing Board Colony Phase 15 Extension' : 'Kukatpally', city: 'Hyderabad', state: 'Telangana', postalCode: '500072', ...HOME,
  });
  const note = text => (worst() ? long(480) : text);
  // [order number, status, kitchen, minutes ago, [[dish, quantity]], extras]
  const seeded = () => [
    [1, 'CHEF_ACCEPTANCE_PENDING', 2, 1, [[11, 1], [12, 2]]],
    [14, 'PAYMENT_PENDING', 5, 4, [[41, 1]]],
    [2, 'CHEF_ACCEPTED', 5, 12, [[42, 1], [44, 2]]],
    [3, 'PREPARING', 6, 25, worst() ? Array.from({length: 10}, (_, i) => [51 + i, i ? 10 : 2]) : [[52, 2]]],
    [4, 'READY_FOR_PICKUP', 2, 40, [[16, 1]]],
    [5, 'OUT_FOR_DELIVERY', 2, 55, [[11, 2], [18, 1], [15, 1]]],
    [10, 'PAID', 1, 90, [[1, 1], [8, 4]]],
    [6, 'DELIVERED', 2, 60 * 26, [[11, 1], [14, 1], [12, 3]]],
    [16, 'DELIVERED', 1, 60 * 30, [[5, 1]], {checkoutId: null}],
    [7, 'DELIVERED', 2, 60 * 50, [[19, 1]]],
    [8, 'CHEF_REJECTED', 3, 60 * 72, [[21, 2]], {chefResponseNote: note('Sorry, we ran out of dosa batter today.'), rejectionCode: 'CHEF_DECLINED'}],
    [15, 'REFUNDED', 4, 60 * 96, [[33, 1]], {rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'}],
    [11, 'REFUND_PENDING', 7, 60 * 120, [[63, 1]], {chefResponseNote: note('Gas cylinder is over, sorry.')}],
    [12, 'REFUNDED', 5, 60 * 170, [[47, 2]]],
    [13, 'REFUND_FAILED', 6, 60 * 200, [[57, 1]]],
    [9, 'CANCELLED', 8, 60 * 240, [[71, 1]]],
  ];
  const acceptance = startedAt => ({requestedAt: new Date(startedAt).toISOString(), lastChanceAt: new Date(startedAt + 300e3).toISOString(), expiresAt: new Date(startedAt + 330e3).toISOString(), serverTime: iso(0), rejectionCode: null});
  const orderView = ({id, checkoutId, status, k, lines: wanted, createdAt, updatedAt, chefResponseNote = null, chefAcceptance = null}) => {
    const {food, tax, platform, delivery} = fees(wanted.reduce((sum, [n, quantity]) => sum + paise(dish(n).price) * quantity, 0));
    return {
      id, checkoutId, customerIdentityId: ids.identity, kitchenId: ids.kitchen(k), kitchenName: kitchen(k).name, status, currency: 'INR', foodSubtotal: food / 100, platformFee: platform / 100, taxAmount: tax / 100, deliveryFee: delivery / 100,
      grandTotal: (food + tax + platform + delivery) / 100, chefResponseNote, prepTimeMinutes: ['CHEF_ACCEPTED', 'PREPARING'].includes(status) ? (worst() ? 1440 : 35) : null, deliveryAddress: addressSnapshot(), chefAcceptance,
      items: wanted.map(([n, quantity]) => { const d = dish(n); return {id: ids.misc(5000 + n), menuItemId: d.id, itemName: d.name, category: d.category, foodType: d.foodType, unitPrice: d.price, quantity, lineTotal: (paise(d.price) * quantity) / 100}; }),
      createdAt, updatedAt,
    };
  };
  const orders = () => {
    if (empty() && !state().placed.length) return [];
    const {t0, placed} = state();
    const old = empty() ? [] : seeded().map(([n, status, k, minutes, wanted, extra = {}]) => {
      const createdAt = new Date(t0 - minutes * 60e3).toISOString();
      // The timer of order 1 runs 5 min + 30 s last chance + 60 s of checking, then starts over.
      const age = ctx.acceptAge ? Number(ctx.acceptAge) : ((Date.now() - t0) / 1000) % 390;
      const chefAcceptance = n === 1 ? acceptance(Date.now() - age * 1000) : extra.rejectionCode ? {rejectionCode: extra.rejectionCode} : null;
      // An unpaid order leaves the list 10 minutes after its last update, so this one keeps moving.
      return orderView({id: ids.order(n), checkoutId: ids.misc(6000 + n), status, k, lines: wanted, createdAt, updatedAt: n === 14 ? iso(-1) : createdAt, chefAcceptance, ...extra});
    });
    // A newly paid order moves one stage every minute.
    const recent = placed.map(order => {
      const status = NEW_ORDER_STAGES[Math.min(5, Math.floor((Date.now() - order.at) / 60e3))];
      const createdAt = new Date(order.at).toISOString();
      return orderView({...order, status, createdAt, updatedAt: iso(0), chefAcceptance: status === 'CHEF_ACCEPTANCE_PENDING' ? acceptance(order.at) : null});
    });
    return [...recent, ...old].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  };
  const withOrder = (id, run) => { const order = orders().find(item => item.id === id); return order ? run(order) : err(404, 'ORDER_NOT_FOUND', 'This order could not be found.'); };
  const tracking = order => {
    const status = {READY_FOR_PICKUP: 'AT_PICKUP', OUT_FOR_DELIVERY: ctx.delivery || 'IN_TRANSIT', DELIVERED: 'DELIVERED'}[order.status];
    if (!status || !order.checkoutId) return {orderId: order.id, deliveryJobId: null, providerId: null, status: null, trackingUrl: null, observedAt: null, history: [], courierLocation: null, deliveryCode: null, routePath: null};
    const step = DELIVERY_CHAIN.indexOf(status);
    const chain = step < 0 ? [...DELIVERY_CHAIN.slice(0, 6), status] : DELIVERY_CHAIN.slice(0, step + 1);
    const start = Date.parse(order.createdAt);
    const history = chain.map((newStatus, i) => { const at = new Date(start + (i + 1) * 60e3).toISOString(); return {oldStatus: i ? chain[i - 1] : null, newStatus, trackingUrl: null, observedAt: at, recordedAt: at}; });
    const onRoad = order.status === 'OUT_FOR_DELIVERY';
    // The rider goes from the kitchen to the door in 10 minutes, then starts again.
    const at = (ctx.pos ? Math.min(0.9999, Number(ctx.pos)) : ((Date.now() - state().t0) / 600e3) % 1) * (ROUTE.length - 1);
    const [a, b] = [ROUTE[Math.floor(at)], ROUTE[Math.floor(at) + 1]];
    return {
      orderId: order.id, deliveryJobId: ids.misc(7001), providerId: 'craves-rider', status, trackingUrl: null, observedAt: history[history.length - 1].observedAt, history,
      courierLocation: onRoad && ctx.rider === 'wait' ? {...KITCHEN_PIN, observedAt: iso(0)} : onRoad && ctx.rider !== '0' ? {latitude: a[0] + (b[0] - a[0]) * (at % 1), longitude: a[1] + (b[1] - a[1]) * (at % 1) + Number(ctx.east || 0), observedAt: iso(0)} : null,
      kitchenPin: onRoad && ctx.pin !== '0' ? KITCHEN_PIN : null,
      deliveryCode: onRoad ? '4821' : null, routePath: onRoad ? encodePolyline(ROUTE) : null,
    };
  };

  // ---- reviews -----------------------------------------------------------------------------------------------------
  function review(orderNumber, k, overallRating, status, more = {}) {
    return {
      reviewId: ids.misc(8000 + orderNumber), orderId: ids.order(orderNumber), kitchenId: ids.kitchen(k), status, version: 1, overallRating, foodTasteRating: overallRating, portionValueRating: null, packagingRating: 4, accuracyRating: null,
      chefPreparationRating: null, deliveryRating: 5, reviewText: worst() ? long(2000) : 'Lovely food, just like home.', tagCodes: worst() ? REVIEW_TAGS.map(tag => tag[0]) : ['TASTY', 'WELL_PACKED'], mediaAssetIds: [], helpfulCount: worst() ? 12480 : 3,
      submittedAt: iso(-3000), updatedAt: iso(-3000), publishedAt: status === 'PUBLISHED' ? iso(-2900) : null, ...more,
    };
  }
  // Kitchens 6 and 8 have no rating yet.
  const reviewCount = k => (k === 6 || k === 8 ? 0 : worst() ? 12480 : [128, 45, 9, 1, 23, 0, 7][k - 1]);
  const publicReview = (k, i) => {
    const reviewId = ids.misc(k * 100000 + i);
    return {
      reviewId, kitchenId: ids.kitchen(k), overallRating: [5, 4, 5, 3, 1, 5][i % 6], foodTasteRating: [5, 4, null][i % 3], portionValueRating: null, packagingRating: null, accuracyRating: null, chefPreparationRating: null, deliveryRating: null,
      reviewText: worst() ? long([2000, 400, 1200][i % 3]) : REVIEW_TEXTS[i % 6], tagCodes: worst() ? REVIEW_TAGS.map(tag => tag[0]) : i % 2 ? ['TASTY'] : [], mediaAssetIds: [],
      helpfulCount: (worst() ? 12480 : i % 4) + (state().helpful.has(reviewId) ? 1 : 0), publishedAt: iso(-1440 * (i + 1)),
    };
  };
  const saveReview = ({params: [orderId], body}, current) => withOrder(orderId, order => {
    if (order.status !== 'DELIVERED') return err(409, 'ORDER_NOT_DELIVERED', 'You can review this order after it is delivered.');
    const {expectedVersion, ...answers} = body;
    const s = state();
    const n = indexOf(ids.order, orderId, 300);
    const made = {...review(n, indexOf(ids.kitchen, order.kitchenId, 8), 5, 'PENDING_MODERATION', {helpfulCount: 0, submittedAt: current ? current.submittedAt : iso(0), updatedAt: iso(0), version: current ? current.version + 1 : 1}), ...answers};
    s.reviews = [made, ...s.reviews.filter(item => item.orderId !== orderId)];
    return made;
  });
  const helpful = (on, reviewId) => {
    state().helpful[on ? 'add' : 'delete'](reviewId);
    return {reviewId, helpfulByCaller: on, helpfulCount: (worst() ? 12480 : 3) + (on ? 1 : 0)};
  };
  /** One page of rows; the cursor is the row to start from. */
  const cursorPage = (rows, query, limit = 20) => {
    const from = Number(query.get('cursor') || 0);
    const size = Number(query.get('limit') || limit);
    const more = from + size < rows.length;
    return {rows: rows.slice(from, from + size), nextCursor: more ? String(from + size) : null, hasMore: more};
  };

  // ---- favorites -----------------------------------------------------------------------------------------------------
  const opensNext = cooking => ({COOKING_LATER_TODAY: iso(150), NOT_TODAY: iso(60 * 20), PAUSED: null}[cooking] ?? null);
  const savedDish = id => {
    const d = dishById(id);
    const shared = {menuItemId: id, evaluatedAt: iso(0), timezoneId: 'Asia/Kolkata'};
    if (!d) return {...shared, found: false, availabilityState: 'MISSING', itemName: null, description: null, category: null, foodType: null, price: null, currency: null, itemStatus: null, itemAvailable: false, kitchenId: null, kitchenName: null, kitchenDisplayName: null, kitchenStatus: null, areaName: null, city: null, state: null, primaryImageUrl: null, scheduleConfigured: false, acceptingOrders: false, paused: false, availableNow: false, nextAvailabilityAt: null};
    const cooking = d.kitchen.state;
    const availabilityState = d.k === 8 && !d.available ? 'RETIRED' : !d.available ? 'ITEM_UNAVAILABLE' : SAVED_STATE[cooking];
    return {
      ...shared, found: true, availabilityState, itemName: d.name, description: d.description, category: d.category, foodType: d.foodType, price: d.price, currency: 'INR', itemStatus: 'ACTIVE', itemAvailable: d.available,
      kitchenId: d.kitchenId, kitchenName: d.kitchen.name, kitchenDisplayName: d.kitchen.displayName, kitchenStatus: 'ACTIVE', areaName: d.kitchen.areaName, city: 'Hyderabad', state: 'Telangana', primaryImageUrl: d.image, scheduleConfigured: true,
      acceptingOrders: cooking !== 'NOT_ACCEPTING', paused: cooking === 'PAUSED', availableNow: availabilityState === 'AVAILABLE_NOW', nextAvailabilityAt: opensNext(cooking),
    };
  };
  const homeCard = (requestedType, requestedId) => {
    const k = requestedType === 'CHEF' ? indexOf(ids.otherChefIdentity, requestedId, 8) : indexOf(ids.kitchen, requestedId, 8);
    const home = kitchen(k);
    const menu = home ? menuOf(k) : [];
    return {
      requestedType, requestedId, exists: Boolean(home), kitchenId: home ? home.id : null, chefIdentityId: home ? ids.otherChefIdentity(k) : null, kitchenName: home ? home.name : null, displayName: home ? home.displayName : null, kitchenStatus: home ? 'ACTIVE' : null,
      areaName: home ? home.areaName : null, city: home ? 'Hyderabad' : null, state: home ? 'Telangana' : null, activeAvailableDishCount: menu.length,
      menuPreview: menu.slice(0, 3).map(d => ({menuItemId: d.id, itemName: d.name, category: d.category, foodType: d.foodType, price: d.price, currency: 'INR', imageUrl: d.image})),
      timezoneId: 'Asia/Kolkata', scheduleConfigured: Boolean(home), acceptingOrders: Boolean(home) && home.state !== 'NOT_ACCEPTING', paused: Boolean(home) && home.state === 'PAUSED', cookingState: home ? home.state : 'MISSING',
      nextAvailabilityAt: home ? opensNext(home.state) : null, evaluatedAt: iso(0),
    };
  };
  const watch = (entityType, entityId, channel, enabled) => ({entityType, entityId, channel, enabled, lastNotifiedAt: null, lastNotificationWindowKey: null, createdAt: iso(-600), updatedAt: iso(0)});
  const favoriteRoutes = (base, map, key) => [
    ['GET', base, ({query}) => { const rows = [...state()[map].values()]; if (key === 'menuItemId') return rows; const page = cursorPage(rows, query, 50); return {items: page.rows, nextCursor: page.nextCursor}; }],
    ['PUT', `${base}/:id`, ({params: [id]}) => { const known = state()[map]; if (!known.has(id)) known.set(id, {[key]: id, createdAt: iso(0)}); return known.get(id); }],
    ['DELETE', `${base}/:id`, ({params: [id]}) => { state()[map].delete(id); return null; }],
  ];

  // ---- food lists and group orders ------------------------------------------------------------------------------------
  const listView = list => ({
    id: list.id, name: list.name, version: list.version, itemCount: list.items.length,
    items: list.items.map(id => { const d = dishById(id); return {menuItemId: id, itemName: d ? d.name : null, availability: !d ? 'UNKNOWN' : d.available && d.kitchen.state === 'COOKING_NOW' ? 'AVAILABLE' : 'UNAVAILABLE', pricePaise: d ? paise(d.price) : null}; }),
  });
  const withList = (id, run) => { const list = state().lists.find(item => item.id === id); return list ? run(list) : err(404, 'FOOD_LIST_NOT_FOUND', 'This list no longer exists.'); };
  function group(n, host, status) {
    const people = worst()
      ? Array.from({length: 20}, (_, i) => ['Venkata Satyanarayana Lakshmi Narasimha'.slice(0, 40), i ? [[11 + (i % 10), 20]] : [[11, 20], [12, 20]]])
      : [['Asha', [[11, 1]]], ['Ravi', [[12, 2], [18, 1]]], ['Meena', []]];
    return {
      id: ids.misc(9000 + n), kitchenId: ids.kitchen(2), title: worst() ? 'Friday office lunch for the full Madhapur platform team, all' : n === 1 ? 'Friday office lunch' : 'Cricket night', status, joinCode: `QA${1233 + n}`,
      joinUntil: status === 'OPEN' ? iso(worst() ? 1439 : 42) : null, version: 1, youAreHost: host,
      people: people.map(([displayName, items], i) => ({participantId: ids.misc(9100 + n * 100 + i), displayName, role: i ? 'GUEST' : 'HOST', you: host ? i === 0 : i === 1, items: items.map(([d, quantity]) => ({menuItemId: ids.dish(d), quantity}))})),
    };
  }
  const groupView = one => {
    const participants = one.people.map(person => {
      const items = person.items.map(item => { const d = dishById(item.menuItemId); return {...item, itemName: d.name, lineTotalPaise: paise(d.price) * item.quantity}; });
      return {...person, items, subtotalPaise: items.reduce((sum, item) => sum + item.lineTotalPaise, 0)};
    });
    const {people, ...rest} = one;
    return {...rest, participants, subtotalPaise: participants.reduce((sum, person) => sum + person.subtotalPaise, 0)};
  };
  const withGroup = run => request => { const one = state().groups.find(item => item.id === request.params[0]); return one ? run(one, request) : err(404, 'GROUP_ORDER_NOT_FOUND', 'This group order no longer exists.'); };
  const update = (one, change) => { Object.assign(one, change, {version: one.version + 1}); return groupView(one); };
  const myItem = withGroup((one, {params: [, menuItemId], body}) => {
    if (one.status !== 'OPEN') return err(409, 'GROUP_ORDER_LOCKED', 'The host has locked this order.');
    const me = one.people.find(person => person.you);
    const quantity = body.quantity || 0;
    me.items = me.items.filter(item => item.menuItemId !== menuItemId);
    if (quantity) {
      if (!dishById(menuItemId)?.available) return err(422, 'DISH_NOT_AVAILABLE', 'This dish is not available now.');
      me.items.push({menuItemId, quantity});
    }
    return update(one, {});
  });

  // ---- labels, food facts, schedules ------------------------------------------------------------------------------------
  const terms = (rows, kind) => rows.map(([code, name, parentCode = null]) => ({code, kind, parentCode, name}));
  const refs = (codes, rows) => codes.map(code => ({code, name: (rows.find(row => row[0] === code) || [code, code])[1]}));
  // A chef's save or removal (null) goes before the ready-made labels and facts, for customers too.
  const NO_LABELS = {cuisines: [], diets: []};
  const labelsOf = d => (state().labels.has(d.id) ? state().labels.get(d.id) || NO_LABELS : {
    cuisines: worst() ? CUISINES.map(row => row[0]) : KITCHEN_CUISINES[d.k - 1],
    diets: worst() ? DIETS.map(row => row[0]) : d.foodType === 'VEG' ? ['no-onion-garlic', 'jain'].slice(0, d.n % 3) : d.n % 2 ? ['high-protein'] : [],
  });
  // Every fourth dish has no food facts.
  const factsOf = d => (state().facts.has(d.id) ? (state().facts.get(d.id) || {}).published || null : d.n % 4 === 0 ? null : {
    allergens: worst() ? ALLERGENS : d.foodType === 'EGG' ? ['EGGS', 'MILK'] : d.n % 3 ? ['MILK', 'GLUTEN_CEREALS'] : [], mayContain: worst() ? ALLERGENS : ['PEANUTS'],
    ingredients: worst() ? Array.from({length: 60}, (_, i) => ({name: `${LONG_NAMES[i % 3]} ${i + 1}`})) : ['Rice', 'Ghee', 'Curry leaves', 'Mustard seeds', 'Turmeric', 'Salt'].map(name => ({name})),
  });
  const withDish = (id, run) => { const d = dishById(id); return d ? run(d) : err(404, 'MENU_ITEM_NOT_FOUND', 'This dish could not be found.'); };
  /** What the chef's own editor shows; a dish made in the app starts with nothing. */
  const chefSaved = (store, id, ready) => {
    const d = dishById(id);
    if (state()[store].has(id)) return state()[store].get(id);
    return d && !empty() ? ready(d) : null;
  };
  const chefLabels = id => chefSaved('labels', id, d => ({version: 1, ...labelsOf(d)}));
  const chefFacts = id => chefSaved('facts', id, d => { const content = factsOf(d); return content && {version: 1, status: 'SUBMITTED', warnings: [], content, published: content}; });
  const saveFacts = (id, next) => { state().facts.set(id, next); return {menuItemId: id, ...next}; };
  /** The signed-in chef's hours and pause, once chef.js has made its state. */
  const ownSchedule = () => Object.entries(ctx.state).filter(([key]) => key.startsWith(`chef:${ctx.scenario}:`)).map(([, value]) => value.schedule).filter(Boolean).pop() || {};
  const noFacts = () => err(404, 'FOOD_FACTS_NOT_FOUND', 'No food facts yet.');
  const kitchenLoad = (extraPrepMinutes, until) => ({extraPrepMinutes, until});
  const schedule = checkoutId => state().schedules.get(checkoutId) || (checkoutId === ids.misc(6010) && !empty() ? makeSchedule(checkoutId, iso(60 * 20), 'Asia/Kolkata') : null);
  const makeSchedule = (checkoutId, requestedFulfilmentAt, requestedTimezone) => ({
    scheduleRequestId: ids.misc(6500), checkoutId, requestedFulfilmentAt, requestedTimezone, status: 'PENDING_CHEF_CONFIRMATION', version: 1, createdAt: iso(-5), updatedAt: iso(-5),
    kitchens: [{orderId: ids.order(10), kitchenId: ids.kitchen(1), status: 'PENDING', paymentGate: 'PAYMENT_AFTER_ALL_CHEFS_CONFIRM', responseNote: null, version: 1, respondedAt: null}],
  });
  const SCHEDULE = '/api/v1/checkouts/:id/schedule';
  const noSchedule = () => err(404, 'SCHEDULE_NOT_FOUND', 'This order is not scheduled.');

  const BANNERS = ['daily-home-feasts.jpg', 'home-kitchen-picks.jpg', 'local-chef-specials.jpg'];
  const LABELS = ['Daily home feasts', 'Home kitchen picks', 'Local chef specials'];
  const ADV = '/api/v1/advanced';

  return [
    // Home, discovery, catalog
    ['GET', '/api/v1/catalog/banners', () => ({banners: empty() ? [] : Array.from({length: worst() ? 20 : 3}, (_, i) => { const id = ids.misc(100 + i); return {id, label: worst() ? long(160) : LABELS[i], imagePath: `/api/v1/catalog/banners/${id}/image`, published: true, sortOrder: i}; })})],
    ['GET', '/api/v1/catalog/banners/:id/image', ({params: [id]}) => fs.readFileSync(path.join(__dirname, 'img', BANNERS[Number(id.slice(-3)) % 100 % 3]))],
    ['GET', '/api/v1/customer/launch-alerts', ({query}) => ({subscribed: state().alerts.has(`${query.get('latitude')},${query.get('longitude')}`)})],
    ['PUT', '/api/v1/customer/launch-alerts', ({body}) => { state().alerts.add(`${body.latitude},${body.longitude}`); return {subscribed: true}; }],
    ['GET', '/api/v1/discovery/menu-items', ({query}) => {
      const {rows, ...page} = pageOf(search(query), query);
      return {...page, menuItems: rows.map(d => ({
        id: d.id, kitchenId: d.kitchenId, kitchenName: d.kitchen.name, kitchenDisplayName: d.kitchen.displayName, areaName: d.kitchen.areaName, city: 'Hyderabad', state: 'Telangana', kitchenLatitude: d.kitchen.latitude, kitchenLongitude: d.kitchen.longitude, distanceMeters: Math.round(d.kitchen.km * 1000),
        itemName: d.name, description: d.description, category: d.category, foodType: d.foodType, price: d.price, currency: 'INR', servesCount: d.servesCount, preparationTimeMinutes: d.prep, spiceLevel: d.spiceLevel, unitPackageWeightGrams: 450, thermoboxRequired: false, primaryImageUrl: d.image,
      }))};
    }],
    ['GET', '/api/v1/discovery/kitchens', ({query}) => {
      const found = [...new Set(search(query).map(d => d.k))].map(kitchen);
      if (query.get('sort') === 'NAME_ASC') found.sort((a, b) => a.name.localeCompare(b.name));
      const asked = query.get('includeOffline') === 'true';
      const list = asked ? [...found.filter(isLive), ...found.filter(k => !isLive(k))] : found.filter(k => k.k !== 4);
      const {rows, ...page} = pageOf(list, query);
      return {...page, kitchens: rows.map(k => ({
        id: k.id, kitchenName: k.name, displayName: k.displayName, description: k.description, areaName: k.areaName, city: 'Hyderabad', state: 'Telangana', latitude: k.latitude, longitude: k.longitude, distanceMeters: Math.round(k.km * 1000),
        activeMenuItemCount: menuOf(k.k).length, chefPhotoUrl: k.chefPhotoUrl, kitchenPhotoUrls: k.kitchenPhotoUrls, availableNow: isLive(k), dishPhotoUrls: menuOf(k.k).map(d => d.image).filter(Boolean).slice(0, 3),
      }))};
    }],
    ['GET', '/api/v1/catalog/kitchens', () => ({kitchens: nearby() ? KITCHENS.map((_, i) => { const k = kitchen(i + 1); return {...publicKitchen(k), distanceKm: k.km, activeMenuItemCount: menuOf(k.k).length}; }) : []})],
    ['GET', '/api/v1/catalog/kitchens/:id', ({params: [id]}) => { const k = kitchenById(id); return k ? publicKitchen(k) : err(404, 'KITCHEN_NOT_FOUND', 'This kitchen could not be found.'); }],
    ['GET', '/api/v1/catalog/kitchens/:id/menu-items', ({params: [id]}) => { const k = kitchenById(id); return k ? menuOf(k.k).map(menuItem) : err(404, 'KITCHEN_NOT_FOUND', 'This kitchen could not be found.'); }],
    ['GET', '/api/v1/catalog/kitchens/:id/availability', ({params: [id], query}) => {
      const k = kitchenById(id);
      if (!k) return err(404, 'KITCHEN_NOT_FOUND', 'This kitchen could not be found.');
      const mine = k.k === 1 ? ownSchedule() : {};
      const accepting = mine.acceptingOrders ?? k.state !== 'NOT_ACCEPTING';
      const paused = k.state === 'PAUSED' || Date.parse(mine.pausedUntil || 0) > Date.now();
      const open = ctx.all !== 'closed' && !['COOKING_LATER_TODAY', 'NOT_TODAY'].includes(k.state) && !(k.k === 1 && ctx.hours === 'closed');
      const local = new Date(Date.parse(query.get('at') || iso(0)) + 5.5 * 36e5).toISOString();
      return {kitchenId: id, evaluatedAt: iso(0), timezoneId: 'Asia/Kolkata', localDate: local.slice(0, 10), localTime: local.slice(11, 19), kitchenActive: true, scheduleConfigured: true, acceptingOrders: accepting, paused, openBySchedule: open, availableNow: accepting && !paused && open};
    }],
    ['POST', '/api/v1/catalog/menu-items/resolve', ({body}) => body.menuItemIds.map(dishById).filter(d => d && d.available).map(d => ({id: d.id, kitchenId: d.kitchenId, itemName: d.name, price: d.price, currency: 'INR', unitPackageWeightGrams: 450, thermoboxRequired: false}))],
    ['GET', '/api/v1/catalog/menu-items/:id', ({params: [id]}) => withDish(id, menuItem)],

    // Public reviews
    ['GET', '/api/v1/public/kitchens/:id/reviews/summary', ({params: [id]}) => {
      const count = reviewCount(indexOf(ids.kitchen, id, 8));
      const average = value => (count ? value : null);
      return {kitchenId: id, reviewCount: count, overallAverage: average(4.6), foodTasteAverage: average(4.8), portionValueAverage: average(4.1), packagingAverage: average(4.4), accuracyAverage: average(4.9), chefPreparationAverage: null, deliveryAverage: average(3.9)};
    }],
    ['GET', '/api/v1/public/kitchens/:id/reviews', ({params: [id], query}) => {
      const k = indexOf(ids.kitchen, id, 8);
      const {rows, ...page} = cursorPage(Array.from({length: Math.min(60, reviewCount(k))}, (_, i) => publicReview(k, i)), query);
      return {...page, items: rows};
    }],

    // Advanced features
    ['GET', `${ADV}/features`, () => FEATURES.map(id => ({id, enabled: true, available: true}))],
    ['GET', `${ADV}/taxonomy/vocabulary`, () => ({cuisines: terms(CUISINES, 'CUISINE'), diets: terms(DIETS, 'DIET')})],
    ['POST', `${ADV}/taxonomy/menu-items/lookup`, ({body}) => body.menuItemIds.map(dishById).filter(Boolean).map(d => { const labels = labelsOf(d); return {menuItemId: d.id, cuisines: refs(labels.cuisines, CUISINES), diets: refs(labels.diets, DIETS)}; })],
    ['GET', `${ADV}/taxonomy/chef/menu-items/:id`, ({params: [id]}) => { const known = chefLabels(id); return known ? {menuItemId: id, ...known} : err(404, 'TAGS_NOT_FOUND', 'No labels yet.'); }],
    ['PUT', `${ADV}/taxonomy/chef/menu-items/:id`, ({params: [id], body}) => { const next = {cuisines: body.cuisines, diets: body.diets, version: (chefLabels(id)?.version ?? 0) + 1}; state().labels.set(id, next); return {menuItemId: id, ...next}; }],
    ['DELETE', `${ADV}/taxonomy/chef/menu-items/:id`, ({params: [id]}) => { state().labels.set(id, null); return null; }],
    ['GET', `${ADV}/food-facts/chef/menu-items/:id`, ({params: [id]}) => { const known = chefFacts(id); return known ? {menuItemId: id, ...known} : noFacts(); }],
    ['PUT', `${ADV}/food-facts/chef/menu-items/:id`, ({params: [id], body}) => { const known = chefFacts(id); return saveFacts(id, {version: (known?.version ?? 0) + 1, status: 'DRAFT', warnings: [], content: {allergens: body.allergens, mayContain: body.mayContain, ingredients: body.ingredients}, published: known?.published}); }],
    ['POST', `${ADV}/food-facts/chef/menu-items/:id/submit`, ({params: [id]}) => { const known = chefFacts(id); return known ? saveFacts(id, {...known, status: 'SUBMITTED', version: known.version + 1, published: known.content}) : noFacts(); }],
    ['DELETE', `${ADV}/food-facts/chef/menu-items/:id`, ({params: [id]}) => { state().facts.set(id, null); return null; }],
    ['GET', `${ADV}/food-facts/menu-items/:id`, ({params: [id]}) => withDish(id, d => {
      const facts = factsOf(d);
      return facts ? {menuItemId: id, ...facts, disclaimer: worst() ? long(500) : 'Declared by the home chef. If you have a severe allergy, message the kitchen before you order.'} : noFacts();
    })],
    ['GET', `${ADV}/kitchen-capacity/kitchens/:id/load`, ({params: [id]}) => (id === ids.kitchen(1) && state().load) || (id === ids.kitchen(2) && !empty() ? kitchenLoad(worst() ? 180 : 20, iso(125)) : kitchenLoad(0, null))],
    ['PUT', `${ADV}/kitchen-capacity/chef/load`, ({body}) => (state().load = kitchenLoad(body.extraPrepMinutes, body.until))],
    ['GET', `${ADV}/saved-feed`, () => ({
      dishes: [...state().favorites.keys()].map(id => {
        const item = savedDish(id);
        return {menuItemId: id, available: item.availableNow, familiarity: {timesOrdered: worst() ? 9999 : id === ids.dish(11) ? 6 : 0}, recovery: item.availableNow ? null : {kitchenName: item.kitchenName, nextAvailabilityAt: item.nextAvailabilityAt, alternatives: [12, 16, 19].map(n => dish(n)).map(d => ({menuItemId: d.id, name: d.name, pricePaise: paise(d.price)}))}};
      }),
      regulars: empty() ? [] : [5, 6].map(k => ({kitchenId: ids.kitchen(k), name: kitchen(k).name, exists: true, deliveredOrders: worst() ? 9999 : k, lastOrderedAt: iso(-1440 * k)})),
    })],
    ['GET', `${ADV}/my-taste-data/consent`, () => state().consent],
    ['PUT', `${ADV}/my-taste-data/consent`, ({body}) => (state().consent = {personalization: body.personalization, productAnalytics: body.productAnalytics})],
    ['GET', `${ADV}/my-taste-data/export`, () => ({lists: state().lists.map(listView), groupOrders: state().groups.map(groupView), consent: state().consent})],
    ['DELETE', `${ADV}/my-taste-data`, () => { Object.assign(state(), {lists: [], groups: [], consent: {personalization: false, productAnalytics: false}}); return null; }],
    // The full copy says one part is missing in "worst", so the warning can be seen.
    ['GET', `${ADV}/my-data/export`, () => ({profile: {name: 'Asha Rao'}, orders: orders(), favorites: [...state().favorites.values()], missing: worst() ? ['addresses'] : []})],
    ['POST', `${ADV}/personalized/rank`, ({body}) => ({personalized: state().consent.personalization, items: body.items.map((item, i) => ({...item, reasons: [['ORDERED_DISH'], ['SAVED_DISH'], ['SAVED_KITCHEN'], ['ORDERED_KITCHEN'], []][i % 5]}))})],
    ['POST', `${ADV}/trust/reports`, ({body}) => { const {reports} = state(); if (reports.has(body.targetId)) return err(409, 'ALREADY_REPORTED', 'You have already reported this. Craves staff are looking at it.'); reports.add(body.targetId); return {id: ids.misc(9900 + reports.size), status: 'OPEN'}; }],
    ['POST', `${ADV}/promotions/cart-offers`, ({body}) => {
      const total = body.items.reduce((sum, item) => { const d = dishById(item.menuItemId); return sum + (d ? paise(d.price) * item.quantity : 0); }, 0);
      const offers = empty() ? [] : offersFor(total, body.code);
      const best = offers.find(item => item.state === 'APPLICABLE');
      return {subtotalPaise: String(total), bestPromotionId: best ? best.offer.id : null, offers};
    }],

    // Food lists
    ['GET', `${ADV}/food-lists`, () => state().lists.map(listView).map(({items, ...summary}) => summary)],
    ['POST', `${ADV}/food-lists`, ({body}) => { const {lists} = state(); if (lists.some(item => item.name === body.name)) return err(409, 'FOOD_LIST_NAME_TAKEN', 'You already have a list with this name.'); const made = {id: ids.misc(3100 + lists.length), name: body.name, version: 1, items: []}; lists.push(made); return listView(made); }],
    ['GET', `${ADV}/food-lists/:id`, ({params: [id]}) => withList(id, listView)],
    ['PATCH', `${ADV}/food-lists/:id`, ({params: [id], body}) => withList(id, list => listView(Object.assign(list, {name: body.name, version: list.version + 1})))],
    ['DELETE', `${ADV}/food-lists/:id`, ({params: [id]}) => { state().lists = state().lists.filter(item => item.id !== id); return null; }],
    ['PUT', `${ADV}/food-lists/:id/items/:dish`, ({params: [id, menuItemId]}) => withList(id, list => { list.items = [...new Set([...list.items, menuItemId])]; list.version++; return listView(list); })],
    ['DELETE', `${ADV}/food-lists/:id/items/:dish`, ({params: [id, menuItemId]}) => withList(id, list => { list.items = list.items.filter(item => item !== menuItemId); list.version++; return listView(list); })],

    // Group orders. Any code joins except FULL00 (group full) and NONE00 (no such group).
    ['GET', `${ADV}/group-orders`, () => state().groups.map(groupView)],
    ['POST', `${ADV}/group-orders`, ({body}) => { const one = {...group(10 + state().groups.length, true, 'OPEN'), kitchenId: body.kitchenId, title: body.title || 'Group order'}; one.people = [{...one.people[0], displayName: body.hostDisplayName || 'Asha', items: []}]; state().groups.push(one); return groupView(one); }],
    ['POST', `${ADV}/group-orders/join`, ({body}) => {
      if (body.code === 'NONE00') return err(404, 'GROUP_ORDER_NOT_FOUND', 'No group order has this code.');
      if (body.code === 'FULL00') return err(409, 'GROUP_ORDER_FULL', 'This group order is full.');
      const known = state().groups.find(item => item.joinCode === body.code);
      if (known) return groupView(known);
      const one = {...group(10 + state().groups.length, false, 'OPEN'), joinCode: body.code};
      if (body.displayName) one.people[1].displayName = body.displayName;
      state().groups.push(one);
      return groupView(one);
    }],
    ['GET', `${ADV}/group-orders/:id`, withGroup(groupView)],
    ['PUT', `${ADV}/group-orders/:id/my-items/:dish`, myItem],
    ['DELETE', `${ADV}/group-orders/:id/my-items/:dish`, myItem],
    ['POST', `${ADV}/group-orders/:id/lock`, withGroup(one => update(one, {status: 'LOCKED'}))],
    ['POST', `${ADV}/group-orders/:id/unlock`, withGroup((one, {body}) => update(one, {status: 'OPEN', joinUntil: iso(body.joinWindowMinutes || 30)}))],
    ['POST', `${ADV}/group-orders/:id/cancel`, withGroup(one => update(one, {status: 'CANCELLED'}))],
    ['POST', `${ADV}/group-orders/:id/leave`, withGroup(one => { state().groups = state().groups.filter(item => item !== one); return null; })],
    ['DELETE', `${ADV}/group-orders/:id/participants/:person`, withGroup((one, {params: [, person]}) => update(one, {people: one.people.filter(item => item.participantId !== person)}))],
    ['POST', `${ADV}/group-orders/:id/checkout`, withGroup((one, {body}) => {
      if (state().cart.length && !body.replaceCart) return err(409, 'HOST_CART_NOT_EMPTY', 'Your cart already has dishes.');
      const wanted = new Map();
      one.people.forEach(person => person.items.forEach(item => wanted.set(item.menuItemId, Math.min(100, (wanted.get(item.menuItemId) || 0) + item.quantity))));
      const cart = refill(wanted);
      return cart.__status ? cart : update(one, {status: 'CHECKED_OUT'});
    })],

    // Favorites
    ...favoriteRoutes('/api/v1/customer/favorites', 'favorites', 'menuItemId'),
    ...favoriteRoutes('/api/v1/customer/favorite-chefs', 'favoriteChefs', 'chefIdentityId'),
    ...favoriteRoutes('/api/v1/customer/favorite-kitchens', 'favoriteKitchens', 'kitchenId'),
    ['GET', '/api/v1/customer/favorite-watches', ({query}) => [...state().watches.values()].filter(item => item.entityType === query.get('entityType'))],
    ['PUT', '/api/v1/customer/favorite-watches/:type/:id', ({params: [type, id], body}) => { const made = watch(type, id, body.channel, body.enabled); state().watches.set(`${type}:${id}:${body.channel}`, made); return made; }],
    ['POST', '/api/v1/discovery/saved/menu-items/resolve', ({body}) => ({evaluatedAt: iso(0), items: body.menuItemIds.map(savedDish)})],
    ['POST', '/api/v1/discovery/favorites/home/resolve', ({body}) => ({evaluatedAt: iso(0), items: [...body.chefIdentityIds.map(id => homeCard('CHEF', id)), ...body.kitchenIds.map(id => homeCard('KITCHEN', id))]})],

    // Cart
    ['GET', '/api/v1/cart', cartView],
    ['POST', '/api/v1/cart/items', ({body}) => add(body.menuItemId, body.quantity) || cartView()],
    ['PUT', '/api/v1/cart/items/:id', ({params: [id], body}) => { const item = state().cart.find(one => one.id === id); if (!item) return err(404, 'CART_ITEM_NOT_FOUND', 'This cart item is no longer there.'); Object.assign(item, {quantity: body.quantity, updatedAt: iso(0)}); return cartView(); }],
    ['DELETE', '/api/v1/cart/items/:id', ({params: [id]}) => { state().cart = state().cart.filter(one => one.id !== id); return cartView(); }],
    ['POST', '/api/v1/cart/validate', cartView],
    ['POST', '/api/v1/cart/clear-if-unchanged', ({body}) => { if (changed(body)) return cartChanged(); state().cart = []; return cartView(); }],
    ['POST', '/api/v1/cart/switch-kitchen', ({body}) => (changed(body.expectedCart) ? cartChanged() : refill([[body.menuItemId, body.quantity]]))],
    ['POST', '/api/v1/cart/reorder-if-unchanged/:id', ({params: [id], body}) => (changed(body.expectedCart) ? cartChanged() : reorder(id))],
    ['POST', '/api/v1/cart/reorder/:id', ({params: [id]}) => reorder(id)],
    ['GET', '/api/v1/cart/preflight', () => {
      const cart = cartView();
      return {
        cartId: cart.id, readyForCurrentCheckoutValidation: true, hasReviewChanges: false, itemCount: cart.items.length, blockingIssueCount: 0, reviewChangeCount: 0, checkedAt: iso(0),
        items: cart.items.map(item => ({cartItemId: item.id, menuItemId: item.menuItemId, quantity: item.quantity, activeAndAvailable: true, blockingIssue: false, cartUnitPrice: item.unitPrice, currentUnitPrice: item.unitPrice, cartKitchenId: item.kitchenId, currentKitchenId: item.kitchenId, cartItemName: item.itemName, currentItemName: item.itemName, issues: []})),
      };
    }],

    // Checkout and payment
    ['POST', '/api/v1/checkout/operations/:id', createCheckout],
    ['GET', '/api/v1/checkout/operations/:id', ({params: [id]}) => { const checkoutId = state().operations.get(id); return checkoutId ? {operationId: id, checkoutId, status: 'SUCCEEDED'} : err(404, 'CHECKOUT_OPERATION_NOT_FOUND', 'This checkout attempt could not be found.'); }],
    ['GET', '/api/v1/checkout/:id/promotion', ({params: [id]}) => { const checkout = state().checkouts.get(id); return checkout && checkout.discount ? {state: 'RESERVED', discountPaise: String(checkout.discount)} : {state: 'NONE', discountPaise: null}; }],
    ['GET', '/api/v1/checkout/:id', ({params: [id]}) => checkoutOut(id)],
    ['GET', `${SCHEDULE}/capability`, ({params: [checkoutId]}) => ({checkoutId, supported: true, effectiveMinLeadMinutes: 120, effectiveMaxHorizonMinutes: 10080, paymentGate: 'PAYMENT_AFTER_ALL_CHEFS_CONFIRM', blockers: []})],
    ['GET', SCHEDULE, ({params: [id]}) => schedule(id) || noSchedule()],
    ['POST', SCHEDULE, ({params: [id], body}) => { const made = makeSchedule(id, body.requestedFulfilmentAt, body.requestedTimezone); state().schedules.set(id, made); return made; }],
    ['DELETE', SCHEDULE, ({params: [id]}) => { const known = schedule(id); if (!known) return noSchedule(); const next = {...known, status: 'CANCELLED', version: known.version + 1}; state().schedules.set(id, next); return next; }],
    ['POST', '/api/v1/payments/orders', ({body}) => {
      const {checkouts, payments} = state();
      const checkout = checkouts.get(body.checkoutId);
      if (!checkout) return err(404, 'CHECKOUT_NOT_FOUND', 'This checkout could not be found.');
      let payment = [...payments.values()].find(item => item.checkoutId === checkout.id);
      if (!payment) {
        const n = payments.size + 1;
        payment = {n, id: ids.misc(2500 + n), checkoutId: checkout.id, status: 'PAYMENT_PENDING', createdAt: iso(0), amount: (checkout.food + checkout.tax + checkout.platform + checkout.delivery - checkout.discount) / 100};
        payments.set(payment.id, payment);
      }
      return paymentView(payment);
    }],
    ['GET', '/api/v1/payments/orders/:id', ({params: [id]}) => withPayment(id, payment => paymentView(settle(payment)))],
    ['POST', '/api/v1/payments/orders/:id/verify', ({params: [id]}) => withPayment(id, payment => paymentView(settle(payment, true)))],

    // Orders
    ['GET', '/api/v1/orders', () => orders().slice(0, 50)],
    ['GET', '/api/v1/orders/page', ({query}) => { const {rows, ...page} = cursorPage(orders().filter(order => !query.get('status') || order.status === query.get('status')), query); return {...page, orders: rows}; }],
    ['GET', '/api/v1/orders/repeat-candidates', () => ({
      items: orders().filter(order => order.status === 'DELIVERED' && order.checkoutId).map((order, i) => ({
        orderId: order.id, kitchenId: order.kitchenId, kitchenName: order.kitchenName, lastOrderedAt: order.createdAt, completedOrdersFromKitchen: worst() ? 9999 : i + 1, items: order.items.map(({menuItemId, itemName, quantity}) => ({menuItemId, itemName, quantity})),
        previousOrderTotal: order.grandTotal, previousOrderCurrency: 'INR', orderLikeLastTimeAvailable: true, preferenceRecallSupported: false, rememberedPreferenceCount: 0, currentValidationNotice: worst() ? long(500) : 'Prices and dishes are checked again before you pay.',
      })),
      nextCursor: null, hasMore: false,
    })],
    ['GET', '/api/v1/orders/:id', ({params: [id]}) => withOrder(id, order => order)],
    ['GET', '/road/:id/road-route', () => ({routePath: ctx.road === '0' ? null : encodePolyline(ROUTE, 1e6)})],
    ['GET', '/api/v1/orders/:id/delivery-status', ({params: [id]}) => withOrder(id, tracking)],
    ['POST', '/api/v1/documents', ({body}) => {
      const order = orders().find(item => item.id === body.sourceId);
      if (!order || (body.type === 'PAYMENT_RECEIPT' && !order.checkoutId)) return err(422, 'DOCUMENT_SOURCE_NOT_ELIGIBLE', 'This order cannot have a receipt.');
      const {documents} = state();
      const id = ids.misc(9500 + indexOf(ids.order, body.sourceId, 300));
      const known = documents.get(id);
      if (known) return known;
      documents.set(id, {id, status: 'READY', bytes: pdf(`Craves QA receipt ${id}`).length});
      return {id, status: 'QUEUED', bytes: null};
    }],
    ['GET', '/api/v1/documents/:id', ({params: [id]}) => state().documents.get(id) || err(404, 'DOCUMENT_NOT_FOUND', 'This document could not be found.')],
    ['GET', '/api/v1/documents/:id/download', ({params: [id]}) => (state().documents.has(id) ? pdf(`Craves QA receipt ${id}`) : err(404, 'DOCUMENT_NOT_FOUND', 'This document could not be found.'))],

    // The customer's own reviews
    ['GET', '/api/v1/orders/:id/review', ({params: [id]}) => state().reviews.find(item => item.orderId === id) || err(404, 'REVIEW_NOT_FOUND', 'No review yet.')],
    ['POST', '/api/v1/orders/:id/review', request => (state().reviews.some(item => item.orderId === request.params[0]) ? err(409, 'REVIEW_ALREADY_EXISTS', 'You have already reviewed this order.') : saveReview(request, null))],
    ['PUT', '/api/v1/orders/:id/review', request => { const known = state().reviews.find(item => item.orderId === request.params[0]); if (!known) return err(404, 'REVIEW_NOT_FOUND', 'No review yet.'); return known.version === request.body.expectedVersion ? saveReview(request, known) : err(409, 'REVIEW_VERSION_CONFLICT', 'This review changed. Refresh and try again.'); }],
    ['GET', '/api/v1/reviews/mine', ({query}) => { const {rows, ...page} = cursorPage(state().reviews, query); return {...page, items: rows}; }],
    ['GET', '/api/v1/reviews/tags', () => REVIEW_TAGS.map(([code, label, dimension], i) => ({code, displayLabel: worst() ? `${label} and everything about it was perfect for our whole family dinner`.slice(0, 100) : label, dimension, active: true, sortOrder: i, updatedAt: iso(-9999)}))],
    ['PUT', '/api/v1/reviews/:id/helpful', ({params: [id]}) => helpful(true, id)],
    ['DELETE', '/api/v1/reviews/:id/helpful', ({params: [id]}) => helpful(false, id)],
    ['POST', '/api/v1/reviews/:id/reports', ({params: [reviewId], body}) => ({reportId: ids.misc(9700), reviewId, reasonCode: body.reasonCode, detail: body.detail ?? null, createdAt: iso(0)})],
  ];
};
