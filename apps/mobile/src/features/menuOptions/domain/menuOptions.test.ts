import {cartChoiceLines, checkoutMenuOptions} from './cartChoices';
import {
  chosenOptionsText,
  groupRule,
  mealHoursText,
  missingGroups,
  parseChosenOptions,
  parseDishOptions,
  parseMealWindows,
  picksExtraPaise,
  picksText,
  rememberText,
  servedNow,
  togglePick,
  validPicks,
  type DishOptions,
} from './menuOptions';

const curry: DishOptions = parseDishOptions({
  menuItemId: 'curry',
  kitchenId: 'k1',
  groups: [
    {
      id: 'size',
      name: 'Size',
      minSelect: 1,
      maxSelect: 1,
      choices: [
        {id: 'half', name: 'Half', priceDeltaPaise: 0, available: true},
        {id: 'full', name: 'Full', priceDeltaPaise: 6000, available: true},
      ],
    },
    {
      id: 'addons',
      name: 'Add-ons',
      minSelect: 0,
      maxSelect: 2,
      choices: [
        {id: 'butter', name: 'Extra butter', priceDeltaPaise: 2000, available: true},
        {id: 'rice', name: 'Jeera rice', priceDeltaPaise: 4000, available: true},
        {id: 'papad', name: 'Papad', priceDeltaPaise: 1000, available: true},
        {id: 'roti', name: 'Butter roti', priceDeltaPaise: 1500, available: false},
      ],
    },
  ],
  mealPeriods: ['LUNCH', 'DINNER'],
  version: 3,
})!;
const windows = parseMealWindows({
  periods: [
    {period: 'DINNER', startsAt: '19:00:00', endsAt: '22:30:00', days: null},
    {period: 'LUNCH', startsAt: '12:00', endsAt: '15:00', days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY']},
    {period: 'LATE_NIGHT', startsAt: '22:00', endsAt: '02:00', days: ['SATURDAY']},
  ],
})!;
/** India time, as a moment. */
const ist = (value: string) => Date.parse(`${value}:00+05:30`);

describe('dish choices', () => {
  it('reads the server answer and survives missing or odd fields', () => {
    expect(curry.groups).toHaveLength(2);
    expect(parseDishOptions({menuItemId: 'x'})).toEqual({menuItemId: 'x', groups: [], mealPeriods: [], version: 0});
    expect(
      parseDishOptions({menuItemId: 'x', groups: [null, {id: 'g', name: 'G', choices: [{id: 'c'}, {id: 'd', name: 'D'}]}], mealPeriods: ['BRUNCH']}),
    ).toEqual({
      menuItemId: 'x',
      groups: [{id: 'g', name: 'G', minSelect: 0, maxSelect: 1, choices: [{id: 'd', name: 'D', priceDeltaPaise: 0, available: true}]}],
      mealPeriods: [],
      version: 0,
    });
    expect(parseDishOptions([])).toBeNull();
    expect(parseMealWindows({})).toBeNull();
  });

  it('names each group’s rule', () => {
    expect(curry.groups.map(groupRule)).toEqual(['Choose 1', 'Up to 2']);
    expect(groupRule({minSelect: 2, maxSelect: 3})).toBe('Choose 2 to 3');
  });

  it('swaps a one-of group, keeps its only pick, and stops a full group', () => {
    const [size, addons] = curry.groups;
    expect(togglePick(size, [], 'half')).toEqual(['half']);
    expect(togglePick(size, ['half', 'butter'], 'full')).toEqual(['butter', 'full']);
    expect(togglePick(size, ['half'], 'half')).toEqual(['half']);
    expect(togglePick(addons, ['butter'], 'butter')).toEqual([]);
    expect(togglePick(addons, ['butter', 'rice'], 'papad')).toBeNull();
    expect(togglePick({...size, minSelect: 0}, ['half'], 'half')).toEqual([]);
  });

  it('drops picks that are gone, off today or above the limit, and says what is still missing', () => {
    expect(validPicks(curry, ['roti', 'old', 'butter', 'full'])).toEqual(['full', 'butter']);
    expect(validPicks(curry, ['butter', 'rice', 'papad'])).toEqual(['butter', 'rice']);
    expect(missingGroups(curry, ['butter']).map(group => group.name)).toEqual(['Size']);
    expect(missingGroups(curry, ['half'])).toEqual([]);
  });

  it('adds up the extra price and writes the picks', () => {
    expect(picksExtraPaise(curry, ['full', 'butter'])).toBe(8000);
    expect(picksText(curry, ['full', 'butter'])).toBe('Full · Extra butter');
    expect(rememberText(curry, ['half', 'butter'])).toBe('Next time Half and Extra butter are picked for you');
    expect(rememberText(curry, ['half'])).toBe('Next time Half is picked for you');
    expect(rememberText(curry, [])).toBe('Next time your choices are picked for you');
  });
});

describe('meal hours', () => {
  it('follows India time, the days, and hours past midnight', () => {
    // 21 Dec 2026 is a Monday.
    expect(servedNow(['LUNCH', 'DINNER'], windows, ist('2026-12-21T12:00'))).toEqual({served: true, meal: 'LUNCH'});
    expect(servedNow(['LUNCH', 'DINNER'], windows, ist('2026-12-21T15:00'))).toEqual({served: false, meal: null});
    expect(servedNow(['LUNCH'], windows, ist('2026-12-20T12:30'))).toEqual({served: false, meal: null});
    expect(servedNow(['DINNER'], windows, ist('2026-12-20T19:30'))).toEqual({served: true, meal: 'DINNER'});
    // Saturday's late night runs into Sunday, and not into Saturday morning.
    expect(servedNow(['LATE_NIGHT'], windows, ist('2026-12-20T01:30')).served).toBe(true);
    expect(servedNow(['LATE_NIGHT'], windows, ist('2026-12-19T01:30')).served).toBe(false);
  });

  it('never blocks a dish without meals or with hours that are not known', () => {
    expect(servedNow([], windows, ist('2026-12-21T04:00')).served).toBe(true);
    expect(servedNow(['BREAKFAST'], windows, ist('2026-12-21T04:00')).served).toBe(true);
    expect(mealHoursText(['BREAKFAST'], windows)).toBeNull();
  });

  it('writes the hours in plain words', () => {
    expect(mealHoursText(['DINNER', 'LUNCH'], windows)).toBe(
      'Served at Lunch (12:00 to 3:00 pm, Mon to Fri) and Dinner (7:00 to 10:30 pm).',
    );
    expect(mealHoursText(['LATE_NIGHT'], windows)).toBe('Served at Late night (10:00 pm to 2:00 am, Sat).');
  });
});

describe('choices in the cart', () => {
  const dishes = [
    {menuItemId: 'curry', kitchenId: 'k1', itemName: 'Paneer curry'},
    {menuItemId: 'dal', kitchenId: 'k1', itemName: 'Dal'},
  ];
  const dal: DishOptions = {...curry, menuItemId: 'dal', groups: [curry.groups[1]], mealPeriods: []};
  const lunch = ist('2026-12-21T12:30');
  const kitchenWindows = new Map([['k1', windows]]);

  it('says what stops the order', () => {
    const missing = cartChoiceLines(dishes, [curry, dal], kitchenWindows, {curry: ['butter']}, lunch);
    expect(missing.get('curry')?.problem).toBe('Choose Size for Paneer curry.');
    expect(missing.get('dal')?.problem).toBeNull();
    const late = cartChoiceLines(dishes, [curry], kitchenWindows, {curry: ['half']}, ist('2026-12-21T16:00'));
    expect(late.get('curry')?.problem).toContain('Paneer curry is not served now. Served at Lunch');
  });

  it('sends every dish that has choices once one is picked, and nothing when none is', () => {
    const picked = cartChoiceLines(dishes, [curry, dal], kitchenWindows, {curry: ['full', 'butter']}, lunch);
    expect(picked.get('curry')).toMatchObject({text: 'Full · Extra butter', extraPaise: 8000, problem: null});
    expect(checkoutMenuOptions(picked)).toEqual({curry: ['full', 'butter'], dal: []});
    expect(checkoutMenuOptions(cartChoiceLines(dishes, [dal], kitchenWindows, {}, lunch))).toBeUndefined();
    expect(checkoutMenuOptions(new Map())).toBeUndefined();
  });
});

describe('what an order kept', () => {
  it('groups the choices on one line and reads anything odd as none', () => {
    const kept = parseChosenOptions([
      {group: 'Extras', choice: 'Raita', price: 20},
      {group: 'Extras', choice: 'Papad', price: 10},
      {group: 'Spice', choice: 'Hot', price: 0},
      {group: 'Broken'},
      null,
    ]);
    expect(chosenOptionsText(kept)).toBe('Extras: Raita, Papad · Spice: Hot');
    expect(parseChosenOptions(undefined)).toEqual([]);
    expect(chosenOptionsText([])).toBe('');
  });
});
