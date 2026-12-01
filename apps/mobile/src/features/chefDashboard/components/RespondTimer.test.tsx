import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {RespondTimer, acceptanceHint} from './RespondTimer';
import type {ChefAcceptance} from '../../../shared/chefAcceptance/chefAcceptance';

const NOW = Date.parse('2026-12-01T10:00:00Z');

function acceptance(over: Partial<ChefAcceptance> = {}): ChefAcceptance {
  return {
    requestedAt: '2026-12-01T09:55:28Z',
    expiresAt: '2026-12-01T10:05:00Z',
    lastChanceAt: null,
    rejectionCode: null,
    clockOffsetMs: 0,
    ...over,
  };
}

function texts(tree: renderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType('Text' as never).map(t => [t.props.children].flat().join(''));
}

function render(element: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(element);
  });
  return tree;
}

describe('RespondTimer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('withoutAcceptanceItRendersTodaysTimer', () => {
    const tree = render(<RespondTimer expiresAt="2026-12-01T10:04:32Z" />);
    expect(texts(tree)).toContain('Respond in 4:32');
  });

  it('inTheWindowItShowsTimeLeftToAccept', () => {
    const tree = render(<RespondTimer acceptance={acceptance({expiresAt: '2026-12-01T10:04:32Z'})} expiresAt="2026-12-01T10:04:32Z" />);
    expect(texts(tree)).toEqual(expect.arrayContaining(['4:32', 'left to accept']));
  });

  it('inTheLastChanceItShowsTheBadge', () => {
    const tree = render(
      <RespondTimer
        acceptance={acceptance({requestedAt: '2026-12-01T09:55:00Z', lastChanceAt: '2026-12-01T09:59:54Z', expiresAt: '2026-12-01T10:00:24Z'})}
        expiresAt="2026-12-01T10:00:24Z"
      />,
    );
    expect(texts(tree)).toEqual(expect.arrayContaining(['Last 30 seconds', '0:24', 'then the order is cancelled']));
  });

  it('theHintNamesTheRealDurations', () => {
    const a = acceptance({requestedAt: '2026-12-01T09:55:28Z', lastChanceAt: '2026-12-01T10:00:28Z', expiresAt: '2026-12-01T10:00:58Z'});
    expect(acceptanceHint(a, NOW)).toBe(
      'No answer in 5 minutes: you get a last 30 seconds, then the order is cancelled and the customer refunded.',
    );
  });

  it('theHintWithoutALastChance', () => {
    const a = acceptance({requestedAt: '2026-12-01T09:55:28Z', expiresAt: '2026-12-01T10:05:28Z'});
    expect(acceptanceHint(a, NOW)).toBe('No answer in 10 minutes: the order is cancelled and the customer refunded.');
  });

  it('theHintInTheLastChanceAndOtherwise', () => {
    const last = acceptance({lastChanceAt: '2026-12-01T09:59:00Z', expiresAt: '2026-12-01T10:00:30Z'});
    expect(acceptanceHint(last, NOW)).toBe('The phone rings and vibrates until you answer.');
    expect(acceptanceHint(undefined, NOW)).toBeNull();
    expect(acceptanceHint(acceptance({expiresAt: '2026-12-01T09:59:00Z'}), NOW)).toBeNull();
  });

  it('theCountdownBlockHasOneSpokenLabel', () => {
    const window = render(<RespondTimer acceptance={acceptance({expiresAt: '2026-12-01T10:04:32Z'})} expiresAt="2026-12-01T10:04:32Z" />);
    expect(window.root.findAll(n => n.props.accessibilityLabel === '4 minutes 32 seconds left to accept').length).toBeGreaterThan(0);
    const last = render(
      <RespondTimer
        acceptance={acceptance({requestedAt: '2026-12-01T09:55:00Z', lastChanceAt: '2026-12-01T09:59:54Z', expiresAt: '2026-12-01T10:00:24Z'})}
        expiresAt="2026-12-01T10:00:24Z"
      />,
    );
    expect(
      last.root.findAll(n => n.props.accessibilityLabel === 'Last chance: 24 seconds, then the order is cancelled').length,
    ).toBeGreaterThan(0);
  });

  it('aCountdownRunsOneTimerAndARefetchDoesNotRestartIt', () => {
    const a = acceptance({expiresAt: '2026-12-01T10:04:32Z'});
    const tree = render(<RespondTimer acceptance={a} expiresAt="2026-12-01T10:04:32Z" />);
    expect(jest.getTimerCount()).toBe(1);
    act(() => {
      tree.update(<RespondTimer acceptance={{...a}} expiresAt="2026-12-01T10:04:32Z" />);
    });
    expect(jest.getTimerCount()).toBe(1);
  });
});
