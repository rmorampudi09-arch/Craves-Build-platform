import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {httpClient} from '../../../core/http/httpClient';
import {SUPPORT_GUEST_CHAT_PATH} from '../api/supportChatApi';
import {GuestSupportChatRouteScreen} from './SupportChatRouteScreens';

jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({goBack: jest.fn(), navigate: jest.fn()}),
  useRoute: () => ({params: undefined}),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../../app/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) => select({auth: {identity: null}}),
}));
jest.mock('../../../core/http/httpClient', () => ({httpClient: {post: jest.fn()}}));

const postMock = httpClient.post as jest.Mock;
let tree: renderer.ReactTestRenderer;
const textOf = (node: unknown): string =>
  node == null || typeof node === 'boolean'
    ? ''
    : typeof node === 'string' || typeof node === 'number'
      ? String(node)
      : Array.isArray(node)
        ? node.map(textOf).join('')
        : React.isValidElement(node)
          ? textOf((node.props as {children?: unknown}).children)
          : '';
/** Every line of text on the screen. */
const shown = () => tree.root.findAllByType(Text).map(node => textOf(node.props.children)).join('\n');

describe('support chat before sign-in', () => {
  afterEach(() => act(() => tree.unmount()));

  it('greets a person with no account, offers sign-in questions and uses the guest route', async () => {
    postMock.mockResolvedValue({reply: 'Check the number and ask for a new code.', supportCase: null});
    await act(async () => {
      tree = renderer.create(<GuestSupportChatRouteScreen />);
    });
    expect(shown()).toContain('I can help you sign in, or answer questions about Craves.');
    expect(shown()).not.toContain('Where is my order?');

    const suggestion = tree.root.findAll(
      node => node.props.accessibilityLabel === 'I did not get my OTP' && typeof node.props.onPress === 'function',
    )[0];
    await act(async () => {
      suggestion!.props.onPress();
    });

    const [path, body] = postMock.mock.calls[0];
    expect(path).toBe(SUPPORT_GUEST_CHAT_PATH);
    expect(body.channel).toBe('APP');
    expect(body.orderId).toBeUndefined();
    expect(body.messages).toEqual([{role: 'user', content: 'I did not get my OTP'}]);
    expect(shown()).toContain('Check the number and ask for a new code.');
  });

  it('tells a guest that Craves will call when a callback request is raised', async () => {
    postMock.mockResolvedValue({reply: 'Our team will call you.', supportCase: {id: 'c1', caseNumber: 'CRV-1042'}});
    await act(async () => {
      tree = renderer.create(<GuestSupportChatRouteScreen />);
    });
    const suggestion = tree.root.findAll(
      node => node.props.accessibilityLabel === 'Ask Craves to call me' && typeof node.props.onPress === 'function',
    )[0];
    await act(async () => {
      suggestion!.props.onPress();
    });
    expect(shown()).toContain('Request CRV-1042 received — our team will call you');
    expect(shown()).not.toContain('notifications');
  });
});
