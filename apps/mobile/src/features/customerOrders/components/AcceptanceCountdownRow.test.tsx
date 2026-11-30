import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AcceptanceCountdownRow} from './AcceptanceCountdownRow';
import type {AcceptanceCountdown} from '../../../shared/chefAcceptance/chefAcceptance';

const base = {windowMs: 300_000, lastChanceMs: 30_000};

function texts(countdown: AcceptanceCountdown) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<AcceptanceCountdownRow countdown={countdown} />);
  });
  const out = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  act(() => tree.unmount());
  return out;
}

describe('AcceptanceCountdownRow', () => {
  it('showsTheTimeLeftInTheWindow', () => {
    const out = texts({...base, phase: 'WINDOW', remainingMs: 272_000, phaseTotalMs: 300_000});
    expect(out).toContain('4:32');
    expect(out).toContain('left for the chef to accept');
  });

  it('showsTheLastChance', () => {
    const out = texts({...base, phase: 'LAST_CHANCE', remainingMs: 24_000, phaseTotalMs: 30_000});
    expect(out).toContain('0:24');
    expect(out).toContain('last chance for the chef');
  });

  it('atZeroItShowsCheckingWithTheKitchen', () => {
    const out = texts({...base, phase: 'CHECKING', remainingMs: 0, phaseTotalMs: null});
    expect(out).toEqual(['Checking with the kitchen…']);
    expect(out).not.toContain('0:00');
  });
});
