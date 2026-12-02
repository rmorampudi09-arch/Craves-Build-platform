import React from 'react';
import {AccessibilityInfo, Animated, StyleSheet, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {Rect} from 'react-native-svg';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {Icon} from '../../../shared/components';
import {colors, font, setRiderTheme} from '../theme';
import type {HomeSummary, Trip} from '../api/contract';
import {connection} from '../state/connection';
import {riderKeys} from '../state/riderQueries';
import {Banner} from './Banner';
import {BottomAction} from './BottomAction';
import {CountdownBar} from './CountdownBar';
import {Keypad} from './Keypad';
import {PhasePanel} from './PhasePanel';
import {RiderHeader} from './RiderHeader';
import {RiderLogo} from './RiderLogo';
import {RiderSplash} from './RiderSplash';
import {SlideToConfirm} from './SlideToConfirm';
import {STATUS_TONE, StatusBadge} from './StatusBadge';
import {StepBar} from './StepBar';
import {Card, HeroCard, RateRow} from './ui';

const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));
jest.mock('../api/riderApi', () => ({
  riderApi: new Proxy({}, {get: () => jest.fn(() => new Promise(() => undefined))}),
}));
// Trip steps waiting on the phone, as the offline strip counts them.
const mockQueue = {pending: 0};
jest.mock('../state/tripQueue', () => ({usePendingActions: () => mockQueue.pending}));

const offline: HomeSummary = {online: false, todayEarningsPaise: 0, todayTrips: 0};
let tree: renderer.ReactTestRenderer;

async function render(node: React.ReactElement, seed: Array<[readonly unknown[], unknown]> = []) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  seed.forEach(([key, data]) => client.setQueryData(key, data));
  await act(async () => {
    tree = renderer.create(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  });
}

// The rendered (host) view, which carries the final style and accessibility props.
const byId = (testID: string) => tree.root.find(node => node.props.testID === testID && typeof node.type === 'string');
const has = (testID: string) => tree.root.findAll(node => node.props.testID === testID).length > 0;
const style = (testID: string) => StyleSheet.flatten(byId(testID).props.style);
// The Pressable itself, whose onPress runs the component's own guard.
const pressable = (testID: string) =>
  tree.root.find(node => node.props.testID === testID && node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('RiderHeader', () => {
  const chip = () => byId('rider-status-chip');

  it('says Offline in a neutral chip, with the title and SOS', async () => {
    await render(<RiderHeader title="Hi, Ravi" />, [[riderKeys.home, offline], [riderKeys.activeTrip, null]]);
    expect(chip().props.accessibilityLabel).toBe('Offline');
    expect(StyleSheet.flatten(chip().props.style).backgroundColor).toBe(colors.surface);
    expect(texts()).toContain('Hi, Ravi');
    // Jest runs mock mode; live mode leaves the tag off (src/app/rider/RiderApp.live.test.tsx).
    expect(texts()).toContain('Demo data');
    act(() => pressable('rider-sos').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Sos', {tripId: undefined});
    expect(byId('rider-sos').props.accessibilityLabel).toBe('SOS, emergency help');
  });

  it('turns green while waiting for orders', async () => {
    await render(<RiderHeader title="Hi, Ravi" />, [[riderKeys.home, {...offline, online: true}], [riderKeys.activeTrip, null]]);
    expect(chip().props.accessibilityLabel).toBe('Online · waiting for orders');
    expect(StyleSheet.flatten(chip().props.style)).toMatchObject({backgroundColor: colors.successSoft, borderColor: colors.successSoft});
  });

  it('shows the trip step and passes the trip to SOS', async () => {
    await render(<RiderHeader title="At the kitchen" tripId="t1" />, [
      [riderKeys.home, {...offline, online: true}],
      [riderKeys.activeTrip, {step: 'AT_KITCHEN'} as Trip],
    ]);
    expect(chip().props.accessibilityLabel).toBe('Trip · step 2 of 4');
    // Steps 1 and 2 take the kitchen's peach, 3 and 4 the customer's mint.
    expect(StyleSheet.flatten(chip().props.style).backgroundColor).toBe(colors.kitchen);
    act(() => pressable('rider-sos').props.onPress());
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Sos', {tripId: 't1'});
  });

  it('says Not active yet for an account that cannot work', async () => {
    await render(<RiderHeader title="Your sign-up" inactive />, [[riderKeys.home, {...offline, online: true}], [riderKeys.activeTrip, null]]);
    expect(chip().props.accessibilityLabel).toBe('Not active yet');
    expect(StyleSheet.flatten(chip().props.style).backgroundColor).toBe(colors.surface);
  });

  it('has a back variant with a title and SOS but no chip', async () => {
    await render(<RiderHeader title="Trip pay" back />, [[riderKeys.home, offline], [riderKeys.activeTrip, null]]);
    expect(has('rider-status-chip')).toBe(false);
    expect(has('rider-sos')).toBe(true);
    expect(byId('rider-back').props.accessibilityLabel).toBe('Back');
    act(() => pressable('rider-back').props.onPress());
    expect(mockNavigation.goBack).toHaveBeenCalled();
    expect(style('rider-header').minHeight).toBe(60);
  });

  it('shows only the chip when there is no title', async () => {
    await render(<RiderHeader />, [[riderKeys.home, offline], [riderKeys.activeTrip, null]]);
    expect(has('rider-status-chip')).toBe(true);
    expect(tree.root.findAll(node => node.props.accessibilityRole === 'header')).toHaveLength(0);
  });

  it("adds a slim strip while the phone can't reach Craves, with the trip steps waiting, until an upload gets through", async () => {
    await render(<RiderHeader title="Go to the kitchen" />, [[riderKeys.home, offline], [riderKeys.activeTrip, null]]);
    expect(has('rider-offline')).toBe(false);
    act(() => connection.update({state: 'ERROR'}));
    expect(byId('rider-offline').props.accessibilityLabel).toBe('No connection. Trying again.');
    act(() => connection.update({state: 'ONLINE'}));
    expect(has('rider-offline')).toBe(false);
    mockQueue.pending = 2;
    act(() => connection.update({state: 'ERROR'}));
    expect(texts()).toContain('No connection. 2 trip steps are saved and will send by themselves.');
    act(() => connection.update({state: 'ERROR', connected: true})); // reached Craves; only offers can't ring
    expect(has('rider-offline')).toBe(false);
    mockQueue.pending = 0;
  });
});

describe('StepBar', () => {
  it('names the four stops, darkens the done ones, marks the current one red, and reads as one element', async () => {
    await render(<StepBar step={2} />);
    const fills = [1, 2, 3, 4].map(n => style(`rider-step-${n}`).backgroundColor);
    expect(fills).toEqual([colors.textPrimary, colors.flameRed, colors.surface, colors.surface]);
    expect(texts()).toEqual(['To kitchen', 'At kitchen', 'To customer', 'Hand over']);
    expect(byId('rider-step-bar').props.accessibilityLabel).toBe('Trip step 2 of 4');
  });

  it('leaves the stops unnamed when it counts something else', async () => {
    await render(<StepBar step={1} label="Step 1 of 4: About you" />);
    expect(texts()).toEqual([]);
    expect(byId('rider-step-bar').props.accessibilityLabel).toBe('Step 1 of 4: About you');
  });
});

describe('CountdownBar', () => {
  const fill = () => byId('bar').findAll(node => typeof node.type === 'string' && node !== byId('bar'))[0];
  const scale = () => StyleSheet.flatten(fill().props.style).transform?.[0]?.scaleX;

  it('runs one native-driver animation for no longer than the time left', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<CountdownBar deadlineMs={Date.now() + 28_000} totalMs={40_000} testID="bar" />);
    const config = timing.mock.calls.at(-1)?.[1];
    expect(config).toMatchObject({toValue: 0, useNativeDriver: true});
    expect(config?.duration).toBeGreaterThan(27_000);
    expect(config?.duration).toBeLessThanOrEqual(28_000);
    expect(style('bar').height).toBe(8);
  });

  it('never runs longer than the whole offer, even with a late deadline', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<CountdownBar deadlineMs={Date.now() + 90_000} totalMs={40_000} testID="bar" />);
    expect(timing.mock.calls.at(-1)?.[1].duration).toBe(40_000);
  });

  it('steps once a second with reduce motion on, instead of animating', async () => {
    jest.useFakeTimers({now: 1_000_000});
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const timing = jest.spyOn(Animated, 'timing');
    await render(<CountdownBar deadlineMs={1_000_000 + 20_000} totalMs={40_000} testID="bar" />);
    expect(timing).not.toHaveBeenCalled();
    expect(scale()).toBeCloseTo(0.5);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(scale()).toBeCloseTo(0.25);
  });

  it('fills up with the time passed in the wait style', async () => {
    jest.useFakeTimers({now: 1_000_000});
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(<CountdownBar deadlineMs={1_000_000 + 360_000} totalMs={480_000} variant="wait" testID="bar" />);
    expect(scale()).toBeCloseTo(0.25);
    expect(style('bar').height).toBe(6);
  });
});

describe('Banner', () => {
  it.each([
    ['warning', colors.warningSoft, colors.warningText],
    ['success', colors.successSoft, colors.successText],
    ['info', colors.muted, colors.textPrimary],
  ] as const)('%s has its fill, text colour and an icon', async (tone, fill, text) => {
    await render(<Banner tone={tone} text="Heavy rain expected after 8 pm." testID="banner" />);
    expect(style('banner').backgroundColor).toBe(fill);
    expect(StyleSheet.flatten(tree.root.findByType(Text).props.style).color).toBe(text);
    expect(tree.root.findAllByType(Icon)).toHaveLength(1);
  });

  it('can drop the icon and carry bold first and closing lines', async () => {
    await render(<Banner tone="warning" icon={null} title="Why it's on hold" text="Ops checks the photo." closing="Decision by Mon 26 Oct." />);
    expect(tree.root.findAllByType(Icon)).toHaveLength(0);
    expect(texts()).toEqual(["Why it's on hold", 'Ops checks the photo.', 'Decision by Mon 26 Oct.']);
  });
});

describe('StatusBadge', () => {
  it('maps every status to the design tone', () => {
    expect(STATUS_TONE).toMatchObject({
      VERIFIED: 'success',
      CREDITED: 'success',
      PAID: 'success',
      PENDING: 'info',
      PROCESSING: 'info',
      HELD: 'warning',
      SOON: 'warning',
      REJECTED: 'error',
    });
  });

  it('renders the tone in a pill that grows with its text, and a compact one under amounts', async () => {
    await render(<StatusBadge status="REJECTED" label="Not accepted" testID="badge" />);
    expect(style('badge')).toMatchObject({minHeight: 26, backgroundColor: colors.errorSoft});
    expect(StyleSheet.flatten(tree.root.findByType(Text).props.style).color).toBe(colors.redText);
    expect(texts()).toEqual(['Not accepted']);
    await render(<StatusBadge status="HELD" label="On hold" compact testID="badge" />);
    expect(style('badge')).toMatchObject({minHeight: 22, backgroundColor: colors.warningSoft});
  });
});

describe('BottomAction', () => {
  it('is 56 dp flame red with a white 19 sp bold label and no shadow, and 72 dp when tall', async () => {
    await render(<BottomAction label="Go online" onPress={jest.fn()} testID="go" />);
    expect(style('go')).toMatchObject({minHeight: 56, borderRadius: 16, backgroundColor: colors.flameRed});
    expect(style('go').elevation).toBeUndefined();
    expect(StyleSheet.flatten(tree.root.findByType(Text).props.style)).toMatchObject({color: colors.white, fontSize: 19, fontFamily: font.bold});
    await render(<BottomAction label="Accept" size="tall" onPress={jest.fn()} testID="go" />);
    expect(style('go').minHeight).toBe(72);
  });

  it('draws the second action white, with a 2 dp flame red line and a red label', async () => {
    await render(<BottomAction label="Go offline" variant="outline" onPress={jest.fn()} testID="go" />);
    expect(style('go')).toMatchObject({borderColor: colors.flameRed, borderWidth: 2, backgroundColor: colors.surface});
    expect(StyleSheet.flatten(tree.root.findByType(Text).props.style).color).toBe(colors.redText);
  });

  it('looks locked and ignores taps when disabled', async () => {
    const onPress = jest.fn();
    await render(<BottomAction label="Delivered" disabled onPress={onPress} testID="go" />);
    expect(pressable('go').props.disabled).toBe(true);
    expect(style('go').backgroundColor).toBe(colors.muted);
  });

  it('sends once while its action is still running', async () => {
    let finish: () => void = () => undefined;
    const onPress = jest.fn(() => new Promise<void>(resolve => (finish = resolve)));
    await render(<BottomAction label="Picked up" onPress={onPress} testID="go" />);
    await act(async () => {
      pressable('go').props.onPress();
    });
    expect(pressable('go').props.disabled).toBe(true);
    await act(async () => {
      pressable('go').props.onPress();
      finish();
    });
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(pressable('go').props.disabled).toBe(false);
  });
});

describe('cards and rows', () => {
  it('keeps cards flat: a radius 20 surface with no line; the hero card is radius 24 with a 2 dp dark line', async () => {
    await render(
      <>
        <Card style={{}}>
          <Text>a</Text>
        </Card>
        <HeroCard>
          <Text>b</Text>
        </HeroCard>
      </>,
    );
    const [card, hero] = tree.root.findAll(node => typeof node.type === 'string' && node.props.style).map(n => StyleSheet.flatten(n.props.style));
    expect(card).toMatchObject({borderRadius: 20, backgroundColor: colors.surface, elevation: 0});
    expect(card.borderWidth).toBeUndefined();
    expect(hero).toMatchObject({borderRadius: 24, borderWidth: 2, borderColor: colors.textPrimary});
  });

  it('puts the label left and the bold value right', async () => {
    await render(<RateRow label="Base pay, first 2 km" value="₹40" total />);
    const [label, value] = tree.root.findAllByType(Text).map(n => StyleSheet.flatten(n.props.style));
    expect(label).toMatchObject({flex: 1, color: colors.textPrimary, fontFamily: font.bold});
    // Never more than 60% of the row: a long value used to leave the label a sliver, one letter a line (the terms).
    expect(value).toMatchObject({textAlign: 'right', fontFamily: font.bold, maxWidth: '60%'});
  });
});

describe('RiderLogo', () => {
  const logo = () => tree.root.findAll(node => node.props.testID === 'rider-logo')[0].props;

  it('is the red tile, named for TalkBack, at sign-in; and the white art alone, silent, on a red ground', async () => {
    await render(<RiderLogo tile width={72} label="Craves Riders" />);
    expect(logo()).toMatchObject({width: 72, height: 72, accessible: true, accessibilityLabel: 'Craves Riders'});
    expect(tree.root.findAllByType(Rect)).toHaveLength(1);

    act(() => tree.unmount());
    await render(<RiderLogo width={200} />);
    expect(logo()).toMatchObject({width: 200, accessible: false});
    // The art is 100 by 44.91: as wide as asked, never stretched.
    expect(logo().height).toBeCloseTo(89.82);
    expect(tree.root.findAllByType(Rect)).toHaveLength(0);
  });
});

describe('SlideToConfirm', () => {
  it('arms on the first tap and confirms on the second, so a bump never sends a step', async () => {
    const onConfirm = jest.fn();
    await render(<SlideToConfirm label="Picked up" onConfirm={onConfirm} testID="slide" />);
    act(() => pressable('slide').props.onPress());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(texts()).toContain('Tap again to confirm');
    act(() => pressable('slide').props.onPress());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(texts()).toContain('Picked up');
  });

  it('lets a drag start on the knob itself, and never on a disabled slide', async () => {
    // The knob holds the drag handlers (a Pressable that already owns a touch is never asked to hand it over).
    const knob = () => tree.root.find(node => node.props.testID === 'slide-knob' && typeof node.props.onStartShouldSetResponder === 'function');
    await render(<SlideToConfirm label="Picked up" onConfirm={jest.fn()} testID="slide" />);
    expect(knob().props.onStartShouldSetResponder({})).toBe(true);
    await render(<SlideToConfirm label="Picked up" onConfirm={jest.fn()} disabled testID="slide" />);
    expect(knob().props.onStartShouldSetResponder({})).toBe(false);
  });

  it('forgets the first tap after 3 s', async () => {
    jest.useFakeTimers();
    const onConfirm = jest.fn();
    await render(<SlideToConfirm label="Picked up" onConfirm={onConfirm} testID="slide" />);
    act(() => pressable('slide').props.onPress());
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    act(() => pressable('slide').props.onPress());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirms at once on TalkBack's double tap, never while disabled, and says how to use it", async () => {
    const onConfirm = jest.fn();
    await render(<SlideToConfirm label="Picked up" onConfirm={onConfirm} testID="slide" />);
    expect(pressable('slide').props.accessibilityHint).toBe('Slide, or tap twice, to confirm');
    act(() => pressable('slide').props.onAccessibilityAction({nativeEvent: {actionName: 'activate'}}));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await render(<SlideToConfirm label="Picked up" onConfirm={onConfirm} disabled testID="slide" />);
    act(() => pressable('slide').props.onAccessibilityAction({nativeEvent: {actionName: 'activate'}}));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(style('slide').backgroundColor).toBe(colors.muted);
  });
});

describe('Keypad', () => {
  it('sends each digit and a delete, with 60 dp keys TalkBack can read', async () => {
    const onDigit = jest.fn();
    const onDelete = jest.fn();
    await render(<Keypad onDigit={onDigit} onDelete={onDelete} testID="key" />);
    act(() => pressable('key-7').props.onPress());
    act(() => pressable('key-back').props.onPress());
    expect(onDigit).toHaveBeenCalledWith('7');
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(byId('key-back').props.accessibilityLabel).toBe('Delete a digit');
    expect(style('key-0').minHeight).toBe(60);
  });
});

describe('Day and Night', () => {
  afterEach(() => act(() => setRiderTheme('day')));
  const panel = <PhasePanel phase="kitchen" verb="Ride to" name="Lakshmi's Kitchen" testID="panel" />;
  const nameColor = () => StyleSheet.flatten(tree.root.findAllByType(Text).find(node => node.props.children === "Lakshmi's Kitchen")?.props.style).color;

  it('draws the kitchen panel peach by day and, as before, dark brown with white words by night', async () => {
    await render(panel);
    expect(style('panel').backgroundColor).toBe('#FFE4CC');
    expect(nameColor()).toBe('#261A15');
    act(() => setRiderTheme('night'));
    await render(panel);
    expect(style('panel').backgroundColor).toBe('#3A2B23');
    expect(nameColor()).toBe('#FFFFFF');
    await render(<PhasePanel phase="customer" verb="Deliver to" name="Anil" testID="panel" />);
    expect(style('panel').backgroundColor).toBe('#0A5C43');
  });

  it('repaints a screen that is already open when the rider switches', async () => {
    await render(<RiderHeader title="Hi, Ravi" />, [[riderKeys.home, offline], [riderKeys.activeTrip, null]]);
    expect(StyleSheet.flatten(byId('rider-status-chip').props.style).backgroundColor).toBe('#FFFFFF');
    act(() => setRiderTheme('night'));
    expect(StyleSheet.flatten(byId('rider-status-chip').props.style).backgroundColor).toBe('#1A1716');
    // No fill of its own: the header takes the screen's colour, the ground or white on a plain screen.
    expect(StyleSheet.flatten(byId('rider-header').props.style).backgroundColor).toBeUndefined();
  });
});

describe('RiderSplash', () => {
  it('shows a rider riding on the brand red, reads as loading, and keeps still with Reduce motion on', async () => {
    const loop = jest.spyOn(Animated, 'loop');
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValueOnce(false);
    await render(<RiderSplash />);
    expect(tree.root.find(node => node.props.accessibilityRole === 'progressbar').props.accessibilityLabel).toBe('Loading…');
    // The name is the Craves Riders logo, drawn: the words around it already tell TalkBack it is loading.
    expect(tree.root.findAll(node => node.props.testID === 'rider-logo')[0].props.accessible).toBe(false);
    expect(StyleSheet.flatten(tree.root.find(node => node.props.testID === 'rider-splash').props.style)).toMatchObject({
      backgroundColor: colors.flameRed,
    });
    expect(loop).toHaveBeenCalledTimes(2);

    act(() => tree.unmount());
    loop.mockClear();
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValueOnce(true);
    await render(<RiderSplash />);
    expect(loop).not.toHaveBeenCalled();
    loop.mockRestore();
  });
});
