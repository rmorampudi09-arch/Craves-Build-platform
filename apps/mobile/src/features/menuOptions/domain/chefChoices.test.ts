import {chefGroupRule, choicesInput, finishGroup, groupForm, newGroup, sameChoices, type GroupForm} from './chefChoices';
import type {OptionGroup} from './menuOptions';

const SIZE: OptionGroup = {
  id: 'g1',
  name: 'Size',
  minSelect: 1,
  maxSelect: 1,
  choices: [
    {id: 'c1', name: 'Half', priceDeltaPaise: 0, available: true},
    {id: 'c2', name: 'Full', priceDeltaPaise: 6050, available: false},
  ],
};
const form = (next: Partial<GroupForm> = {}): GroupForm => ({...groupForm(SIZE), ...next});
const problem = (value: GroupForm, others: OptionGroup[] = []) => {
  const finished = finishGroup(value, others);
  return 'problem' in finished ? finished.problem : null;
};

it('opens a saved group with prices in rupees and gives the same group back', () => {
  expect(groupForm(SIZE).choices.map(choice => choice.price)).toEqual(['', '60.5']);
  expect(finishGroup(groupForm(SIZE), [SIZE])).toEqual({group: SIZE});
});

it('says the first thing to fix', () => {
  const [half, full] = form().choices;
  expect(problem(newGroup())).toBe('Give the group a name, such as Size.');
  expect(problem({...newGroup(), name: 'Size'})).toBe('Add at least one choice.');
  expect(problem(form({id: 'new:9', name: ' size '}), [SIZE])).toBe('This dish already has a group called size.');
  expect(problem(form({choices: [half, {...full, name: ' '}]}))).toBe('Every choice needs a name.');
  expect(problem(form({choices: [half, {...full, name: 'half'}]}))).toBe('half is there twice.');
  expect(problem(form({choices: [half, {...full, price: '10001'}]}))).toBe('Check the extra price of Full. It can be 0 to 10,000 rupees.');
  expect(problem(form({choices: [half, {...full, price: '-5'}]}))).toContain('Check the extra price');
  expect(problem(form({minSelect: 2, maxSelect: 1}))).toBe('The most a customer can pick is lower than the least.');
  expect(problem(form({maxSelect: 3}))).toBe('Customers can pick up to 3, but the group has only 2 choices.');
});

it('drops empty rows and sends new groups and choices without an id', () => {
  const fresh: GroupForm = {...newGroup(), name: ' Add-ons ', minSelect: 0, maxSelect: 1};
  fresh.choices = [{...fresh.choices[0], name: ' Raita ', price: '20'}, fresh.choices[1]];
  const finished = finishGroup(fresh, [SIZE]);
  if ('problem' in finished) throw new Error(finished.problem);
  const input = choicesInput({groups: [SIZE, finished.group], mealPeriods: ['LUNCH']});
  expect(input.mealPeriods).toEqual(['LUNCH']);
  expect(input.groups[0]).toEqual(SIZE);
  expect(input.groups[1]).toEqual({
    name: 'Add-ons',
    minSelect: 0,
    maxSelect: 1,
    choices: [{name: 'Raita', priceDeltaPaise: 2000, available: true}],
  });
});

it('writes the rule and compares drafts without caring for the order of meals', () => {
  expect([[1, 1], [0, 2], [1, 3]].map(([minSelect, maxSelect]) => chefGroupRule({minSelect, maxSelect}))).toEqual([
    'Customer must pick exactly 1',
    'Customer may pick up to 2',
    'Customer must pick 1 to 3',
  ]);
  expect(sameChoices({groups: [SIZE], mealPeriods: ['LUNCH', 'DINNER']}, {groups: [SIZE], mealPeriods: ['DINNER', 'LUNCH']})).toBe(true);
  expect(sameChoices({groups: [SIZE], mealPeriods: []}, {groups: [], mealPeriods: []})).toBe(false);
});
