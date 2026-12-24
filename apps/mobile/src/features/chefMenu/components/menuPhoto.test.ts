import {dishesFromReading} from './menuPhoto';

jest.mock('../../../core/media/readPhoto', () => ({readPhoto: jest.fn()}));

describe('dishesFromReading', () => {
  it('uses the English name, keeps a plain price and drops dishes with no name', () => {
    expect(
      dishesFromReading({
        kind: 'MENU',
        items: [
          {name: 'పులిహోర', nameInEnglish: 'Pulihora', price: '80', description: 'Tamarind rice'},
          {name: 'గారెలు', nameInEnglish: null, price: '₹40 / plate', description: null},
          {name: '  ', price: '10'},
          'not a dish',
        ],
      }),
    ).toEqual([
      {itemName: 'Pulihora', price: '80', description: 'Tamarind rice'},
      {itemName: 'గారెలు', price: '', description: ''},
    ]);
  });

  it('gives an empty list for an answer with no dishes', () => {
    expect(dishesFromReading(null)).toEqual([]);
    expect(dishesFromReading({items: 'x'})).toEqual([]);
  });
});
