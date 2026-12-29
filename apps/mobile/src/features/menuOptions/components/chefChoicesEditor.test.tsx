import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import {menuOptionsApi} from '../api/menuOptionsApi';
import {EMPTY_CHOICES, type ChefChoicesDraft} from '../domain/chefChoices';
import {WEEK_DAYS, type MealWindow} from '../domain/menuOptions';
import {ChefMealHoursScreen} from '../screens/ChefMealHoursScreen';
import {ChefChoicesSection} from './ChefChoicesSection';

const mockSave = jest.fn();
const mockToast = jest.fn();
let mockHours: {windows: MealWindow[] | null; failed: boolean};
jest.mock('../state/useChefMealHours', () => ({useChefMealHours: () => ({...mockHours, reload: jest.fn(async () => undefined), save: mockSave})}));
jest.mock('../../chefMenu/state/useChefMenuModel', () => {
  const items = [{id: 'dish-1'}, {id: 'dish-2'}];
  return {useChefMenuModel: () => ({items})};
});
jest.mock('../api/menuOptionsApi', () => ({menuOptionsApi: {lookup: jest.fn()}}));
jest.mock('../../chefProfile/components/ChefSwitch', () => ({ChefSwitch: 'ChefSwitch'}));
jest.mock('../../chefShell/components/ui', () => {
  const Pass = ({children, footer}: {children: React.ReactNode; footer?: React.ReactNode}) => [children, footer];
  return {
    ...jest.requireActual('../../chefShell/components/ui/ChipTap'),
    ChefActionButton: 'ChefActionButton',
    ChefCard: Pass,
    ChefScreen: Pass,
    ChefSheet: ({visible, ...rest}: {visible: boolean; children: React.ReactNode}) => (visible ? Pass(rest) : null),
    ChefTopBar: () => null,
    useChefToast: () => ({show: mockToast}),
  };
});

const lunch: MealWindow = {period: 'LUNCH', startsAt: '12:00', endsAt: '15:00', days: [...WEEK_DAYS]};
let tree: renderer.ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const find = (name: string) =>
  tree.root.find(node => typeof node.props.onPress === 'function' && [node.props.accessibilityLabel, node.props.label].includes(name));
const press = async (name: string) => {
  await act(async () => find(name).props.onPress());
};
const type = (label: string, value: string) =>
  act(() => tree.root.find(node => typeof node.props.onChangeText === 'function' && node.props.label === label).props.onChangeText(value));

beforeEach(() => {
  jest.clearAllMocks();
  mockHours = {windows: [lunch], failed: false};
  jest.mocked(menuOptionsApi.lookup).mockResolvedValue([{menuItemId: 'dish-1', version: 1, groups: [], mealPeriods: ['LUNCH']}]);
});
afterEach(() => act(() => tree.unmount()));

describe('choices on the dish form', () => {
  let draft: ChefChoicesDraft;
  function Form() {
    const [value, setValue] = React.useState(EMPTY_CHOICES);
    draft = value;
    return <ChefChoicesSection disabled={false} draft={value} error={null} onChange={setValue} onMealHours={jest.fn()} price="100" />;
  }

  it('adds a group, says what is wrong first, and turns a meal on', async () => {
    await act(async () => {
      tree = renderer.create(<Form />);
    });
    await press('Add a choice group');
    await press('Done');
    expect(tree.root.findAll(node => node.props.message === 'Give the group a name, such as Size.').length).toBeGreaterThan(0);
    type('Group name', 'Size');
    type('Choice 1', 'Half');
    type('Choice 2', 'Full');
    await press('Done');
    expect(draft.groups).toMatchObject([{name: 'Size', minSelect: 1, maxSelect: 1, choices: [{name: 'Half'}, {name: 'Full'}]}]);
    expect(texts()).toEqual(expect.arrayContaining(['Size', 'Customer must pick exactly 1', 'Customers pick these on the dish. Extra prices add to ₹100.']));
    await press('Lunch');
    expect(draft.mealPeriods).toEqual(['LUNCH']);
    await press('Edit Size');
    await press('Remove this group');
    expect(draft.groups).toEqual([]);
  });
});

describe('Meal hours', () => {
  const navigation = {goBack: jest.fn()};
  const open = () =>
    act(async () => {
      tree = renderer.create(<ChefMealHoursScreen navigation={navigation as never} route={{} as never} />);
    });

  it('protects a meal in use, adds one, checks its days and saves', async () => {
    await open();
    expect(texts()).toContain('Used by 1 dish');
    expect(find('Remove Lunch').props.disabled).toBe(true);
    await press('Add a meal');
    await press('Breakfast');
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) await press(`Breakfast on ${day}`);
    await press('Save meal hours');
    expect(mockSave).not.toHaveBeenCalled();
    expect(tree.root.findAll(node => node.props.message === 'Pick at least one day for Breakfast.').length).toBeGreaterThan(0);
    await press('Breakfast on Sun');
    mockSave.mockRejectedValueOnce(new AppApiError('PERIOD_IN_USE', 'In use', 409));
    await press('Save meal hours');
    expect(navigation.goBack).not.toHaveBeenCalled();
    await press('Save meal hours');
    expect(mockSave).toHaveBeenLastCalledWith([{period: 'BREAKFAST', startsAt: '07:00', endsAt: '10:00', days: ['SUNDAY']}, lunch]);
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('offers to try again when the hours could not be read', async () => {
    mockHours = {windows: null, failed: true};
    await open();
    expect(texts().join(' ')).toContain('We couldn’t load your meal hours.');
  });
});
