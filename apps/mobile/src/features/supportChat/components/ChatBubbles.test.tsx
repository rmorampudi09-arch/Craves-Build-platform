import React from 'react';
import {Linking} from 'react-native';
import {richText} from './ChatBubbles';

type Link = React.ReactElement<{children: [React.ReactElement<{onPress: () => void; children: string}>, unknown]}>;

describe('support chat reply text', () => {
  it('makes both Craves phone lines tappable and leaves other numbers as text', () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const parts = richText('Call 040 4590 3153 or 8367366787, not 9999999999.');
    const links = parts.filter((part): part is Link => React.isValidElement(part)).map(part => part.props.children[0]);

    expect(links.map(link => link.props.children)).toEqual(['040 4590 3153', '8367366787']);
    links.forEach(link => link.props.onPress());
    expect(openURL.mock.calls).toEqual([['tel:04045903153'], ['tel:8367366787']]);
    expect(parts[parts.length - 1]).toBe(', not 9999999999.');
  });
});
