import React from 'react';
import {Alert, Switch, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {apiClient} from '../../core/http/apiClient';
import {ERASE_CONFIRM, YourDataCard} from './tasteData';

let mockOn = true;
jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), put: jest.fn(), post: jest.fn(), delete: jest.fn()}}));

const api = apiClient as unknown as Record<'get' | 'put' | 'post' | 'delete', jest.Mock>;
let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];

describe('your data', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOn = true;
  });
  afterEach(() => tree && act(() => tree.unmount()));

  it('offers a download and a delete, and no switch for picks that Home no longer shows', async () => {
    api.get.mockResolvedValue({data: {}});
    await act(async () => {
      tree = renderer.create(<YourDataCard />);
    });
    expect(lines()).toEqual(expect.arrayContaining(['Your data', 'Download my data', 'Delete my taste data']));
    expect(lines().join(' ')).not.toMatch(/picks/i);
    expect(tree.root.findAllByType(Switch)).toEqual([]);
  });

  it('shows nothing while the server does not offer it', async () => {
    mockOn = false;
    await act(async () => {
      tree = renderer.create(<YourDataCard />);
    });
    expect(tree.toJSON()).toBeNull();
  });

  it('deletes taste data only after the person confirms, with the confirm header', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.delete.mockResolvedValue({data: {}});
    await act(async () => {
      tree = renderer.create(<YourDataCard />);
    });
    act(() => labelled('Delete my taste data')!.props.onPress());
    expect(alert.mock.calls[0]![1]).toBe(ERASE_CONFIRM);
    expect(api.delete).not.toHaveBeenCalled();

    await act(async () => {
      (alert.mock.calls[0]![2] as {onPress?: () => void}[])[1]!.onPress!();
    });
    expect(api.delete).toHaveBeenCalledWith('/api/v1/advanced/my-taste-data', {headers: {'X-Confirm-Erase': 'ERASE'}});
    expect(lines()).toContain('Your taste data is deleted.');
  });
});
