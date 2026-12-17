import type { PortForward } from 'insomnia-data';
import { describe, expect, it } from 'vitest';

import { getOrInheritPortForward } from '../inheritance';

const forward = (resourceName: string): PortForward => ({ type: 'kubernetes', resourceName, port: 80 });
const none: PortForward = { type: 'none' };

describe('getOrInheritPortForward', () => {
  it('prefers the request, then the closest folder, then the collection', () => {
    const workspace = { portForward: forward('collection') };
    const requestGroups = [{ portForward: {} }, { portForward: forward('near') }, { portForward: forward('far') }];

    expect(getOrInheritPortForward({ request: { portForward: forward('own') }, requestGroups, workspace })).toEqual(
      forward('own'),
    );
    expect(getOrInheritPortForward({ request: {}, requestGroups, workspace })).toEqual(forward('near'));
    expect(getOrInheritPortForward({ request: { portForward: {} }, requestGroups: [], workspace })).toEqual(
      forward('collection'),
    );
  });

  it('stops inheriting at none', () => {
    const workspace = { portForward: forward('collection') };
    expect(getOrInheritPortForward({ request: { portForward: none }, requestGroups: [], workspace })).toEqual(none);
    expect(getOrInheritPortForward({ request: {}, requestGroups: [{ portForward: none }], workspace })).toEqual(none);
  });

  it('is none when nothing is configured', () => {
    expect(getOrInheritPortForward({ request: {}, requestGroups: [] })).toEqual(none);
  });
});
