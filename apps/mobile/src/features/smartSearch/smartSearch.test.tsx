import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {askKitchenSwitch} from '../cart/components/KitchenSwitchDialog';
import {addCartItem} from '../cart/state/cartMutations';
import {menuOptionsApi} from '../menuOptions/api/menuOptionsApi';
import {CustomerAskCravesScreen} from './CustomerAskCravesScreen';
import {FoundDishRow} from './FoundDishRow';
import {
  messagesToSend,
  parseSearchAnswer,
  resetAskCravesForTests,
  smartSearchApi,
  useAskCravesOn,
  useSmartSearch,
  type ChatMessage,
  type FoundDish,
  type SearchAnswer,
} from './smartSearch';

let mockOn = true;
let mockCart: {lines: {menuItemId: string; kitchenId: string; quantity: number}[]} | null = null;
const mockPlace = {latitude: 17.4, longitude: 78.4, label: 'Home', addressId: 'a1'};
const mockDispatch = jest.fn();
jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn, isAdvancedFeatureOn: () => mockOn}));
jest.mock('../../app/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({customerShell: {selectedLocation: mockPlace}, cart: {snapshot: mockCart}}),
}));
jest.mock('../cart/state/cartMutations', () => ({addCartItem: jest.fn(command => command), switchCartKitchen: jest.fn()}));
jest.mock('../cart/components/KitchenSwitchDialog', () => ({askKitchenSwitch: jest.fn()}));
jest.mock('../menuOptions/api/menuOptionsApi', () => ({menuOptionsApi: {lookup: jest.fn()}}));
jest.mock('../../shared/components/ScreenShell', () => ({ScreenShell: 'ScreenShell'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const DISH: FoundDish = {
  menuItemId: 'dish-1',
  kitchenId: 'kitchen-1',
  itemName: 'Moong dal khichdi',
  kitchenName: 'Annapurna Home Kitchen',
  foodType: 'VEG',
  imageUrl: null,
  pricePaise: 11_000,
  distanceMeters: 1200,
};
const raw = {...DISH, description: 'x', score: 4};
let tree: renderer.ReactTestRenderer;
const mount = async (element: React.ReactElement) => {
  await act(async () => {
    tree = renderer.create(element);
  });
};
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const press = async (label: string) => {
  const target = tree.root.find(node => typeof node.props?.onPress === 'function' && node.props.accessibilityLabel === label);
  await act(async () => target.props.onPress());
};

beforeEach(() => {
  jest.restoreAllMocks();
  mockOn = true;
  mockCart = null;
  resetAskCravesForTests();
  mockDispatch.mockReset().mockResolvedValue({status: 'SUCCEEDED'});
  jest.mocked(addCartItem).mockClear();
  jest.mocked(askKitchenSwitch).mockClear();
  jest.mocked(menuOptionsApi.lookup).mockReset().mockResolvedValue([]);
});
afterEach(() => act(() => tree?.unmount()));

describe('reading answers', () => {
  it('keeps what it can show and drops the rest', () => {
    expect(
      parseSearchAnswer({plan: {matchedPhrases: ['no onion garlic', 'dinner', 'dinner', 7]}, dishes: [raw, {...raw, pricePaise: null}, {}, null]}),
    ).toEqual({lookingFor: ['no onion garlic', 'dinner'], dishes: [DISH]});
    expect(parseSearchAnswer({dishes: [{...raw, imageUrl: 'http://x/y.jpg', distanceMeters: -1}]}).dishes[0]).toMatchObject({
      imageUrl: null,
      distanceMeters: null,
    });
    expect(() => parseSearchAnswer({plan: {}})).toThrow('SMART_SEARCH_INVALID_RESPONSE');
  });

  it('sends the newest ten messages, 3,000 letters at most, starting with the customer', () => {
    const talk = (count: number, length: number): ChatMessage[] =>
      Array.from({length: count}, (_, index) => ({role: index % 2 ? 'ASSISTANT' : 'USER', text: String(index).padEnd(length, '.')}));
    const long = messagesToSend(talk(15, 10));
    expect(long).toHaveLength(9);
    expect([long[0].role, long[8].text.slice(0, 2)]).toEqual(['USER', '14']);
    const wide = messagesToSend(talk(9, 900));
    expect(wide.every(message => message.text.length === 500)).toBe(true);
    expect(wide.length).toBe(5);
  });
});

describe('search by meaning', () => {
  let found: SearchAnswer | null;
  function Search({query}: {query: string}) {
    found = useSmartSearch(query, mockPlace);
    return null;
  }
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const settle = () => act(async () => jest.advanceTimersByTimeAsync(400));

  it('asks once typing stops', async () => {
    const dishes = jest.spyOn(smartSearchApi, 'dishes').mockResolvedValue({lookingFor: [], dishes: [DISH]});
    await mount(<Search query="lig" />);
    act(() => tree.update(<Search query="light dinner" />));
    await settle();
    expect(dishes).toHaveBeenCalledTimes(1);
    expect(dishes.mock.calls[0].slice(0, 2)).toEqual(['light dinner', {latitude: 17.4, longitude: 78.4}]);
    expect(found?.dishes).toEqual([DISH]);
    act(() => tree.update(<Search query="light dinner x" />));
    expect(found).toBeNull();
  });

  it('leaves the normal search alone when it fails, finds nothing, is off, or the words are too short', async () => {
    const dishes = jest.spyOn(smartSearchApi, 'dishes').mockRejectedValueOnce(new Error('503')).mockResolvedValue({lookingFor: ['dinner'], dishes: []});
    await mount(<Search query="dinner" />);
    await settle();
    expect(found).toBeNull();
    act(() => tree.update(<Search query="dinners" />));
    await settle();
    expect(found).toBeNull();
    act(() => tree.update(<Search query="di" />));
    await settle();
    mockOn = false;
    act(() => tree.update(<Search query="dinner" />));
    await settle();
    expect(dishes).toHaveBeenCalledTimes(2);
  });
});

describe('ADD', () => {
  const onOpen = jest.fn();
  beforeEach(() => onOpen.mockClear());
  const row = () => mount(<FoundDishRow dish={DISH} divider={false} onOpen={onOpen} />);

  it('puts a plain dish in the cart', async () => {
    await row();
    expect(texts()).toEqual(expect.arrayContaining(['Moong dal khichdi', 'Annapurna Home Kitchen · 1.2 km away', '₹110']));
    await press('Add Moong dal khichdi to cart');
    expect(addCartItem).toHaveBeenCalledWith({menuItemId: 'dish-1', quantity: 1});
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens the dish when it has choices, or when they cannot be read', async () => {
    jest.mocked(menuOptionsApi.lookup).mockResolvedValueOnce([{menuItemId: 'dish-1', version: 1, mealPeriods: ['LUNCH'], groups: []}]);
    await row();
    await press('Add Moong dal khichdi to cart');
    jest.mocked(menuOptionsApi.lookup).mockRejectedValueOnce(new Error('offline'));
    await press('Add Moong dal khichdi to cart');
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(addCartItem).not.toHaveBeenCalled();
  });

  it('asks before changing kitchen, and says why an add failed', async () => {
    mockCart = {lines: [{menuItemId: 'other', kitchenId: 'kitchen-2', quantity: 1}]};
    await row();
    await press('Add Moong dal khichdi to cart');
    expect(askKitchenSwitch).toHaveBeenCalledTimes(1);
    expect(addCartItem).not.toHaveBeenCalled();
    act(() => tree.unmount());
    mockCart = null;
    mockDispatch.mockResolvedValue({status: 'FAILED', error: {message: 'This dish is sold out.'}});
    await row();
    await press('Add Moong dal khichdi to cart');
    expect(texts()).toContain('This dish is sold out.');
  });
});

describe('Ask Craves', () => {
  const navigation = {navigate: jest.fn(), goBack: jest.fn()};
  let entryOn: boolean;
  function Entry() {
    entryOn = useAskCravesOn();
    return null;
  }
  const open = (text?: string) =>
    mount(
      <>
        <Entry />
        <CustomerAskCravesScreen navigation={navigation as never} route={{params: text ? {text} : undefined} as never} />
      </>,
    );
  const box = () => tree.root.findByType(TextInput);

  it('sends the talk so far and shows the answer with its dishes', async () => {
    const ask = jest.spyOn(smartSearchApi, 'ask').mockResolvedValueOnce({reply: 'Vegetarian or with chicken?', dishes: []});
    await open('Something warm');
    expect(box().props.value).toBe('Something warm');
    await press('Send');
    expect(texts()).toEqual(expect.arrayContaining(['Something warm', 'Vegetarian or with chicken?']));
    ask.mockResolvedValueOnce({reply: 'Here is one.', dishes: [DISH]});
    act(() => box().props.onChangeText('Vegetarian'));
    await press('Send');
    expect(ask.mock.calls[1][0].map(message => message.text)).toEqual(['Something warm', 'Vegetarian or with chicken?', 'Vegetarian']);
    await press('Open Moong dal khichdi');
    expect(navigation.navigate).toHaveBeenCalledWith('CustomerDishDetail', {menuItemId: 'dish-1'});
  });

  it('keeps the words when an answer does not come', async () => {
    jest.spyOn(smartSearchApi, 'ask').mockRejectedValueOnce(new AppApiError('AI_SEARCH_RATE_LIMITED', 'Slow down', 429));
    await open('Something warm');
    await press('Send');
    expect(box().props.value).toBe('Something warm');
    expect(texts()).toContain('That’s a lot of messages. Wait a minute, then try again.');
    expect(entryOn).toBe(true);
  });

  it('hides every way in once the server says it is not set up', async () => {
    jest.spyOn(smartSearchApi, 'ask').mockRejectedValueOnce(new AppApiError('AI_SEARCH_NOT_CONFIGURED', 'Not configured', 503));
    await open('Something warm');
    expect(entryOn).toBe(true);
    await press('Send');
    expect(entryOn).toBe(false);
    expect(texts()).toContain('Ask Craves is not ready yet. Please use search for now.');
  });
});
