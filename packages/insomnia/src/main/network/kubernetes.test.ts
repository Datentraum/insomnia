import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

import type { KubernetesPortForward } from 'insomnia-data';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  approveKubeConfig,
  buildConnectTo,
  ensurePortForward,
  getContexts,
  getForwardedPort,
  getResources,
  parseResources,
  stopPortForward,
} from './kubernetes';

const storage = vi.hoisted(() => {
  // The shared test setup already loaded the module under test, which would keep its unmocked imports
  vi.resetModules();
  // Never reach a real cluster from here, even if a mock does not apply
  process.env.KUBECONFIG = '/dev/null';
  return new Map<string, unknown>();
});

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }));
vi.mock('../electron-storage', () => ({
  getElectronStorage: () => ({
    getItem: (key: string, fallback: unknown) => storage.get(key) ?? fallback,
    setItem: (key: string, value: unknown) => storage.set(key, value),
  }),
}));

const target: KubernetesPortForward = {
  type: 'kubernetes',
  context: 'dev',
  namespace: 'shop',
  resourceType: 'service',
  resourceName: 'orders',
  port: 8080,
};

// ChildProcess and its streams are EventEmitters
/* eslint-disable unicorn/prefer-event-target */
const createChild = () =>
  Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
/* eslint-enable unicorn/prefer-event-target */

const mockSpawn = () => {
  const child = createChild();
  vi.mocked(spawn).mockReturnValueOnce(child as any);
  return child;
};
const mockExecFile = (stdout: string) =>
  vi
    .mocked(execFile)
    .mockImplementationOnce(((_file: string, _args: string[], _options: unknown, callback: any) =>
      callback(null, stdout, '')) as any);

describe('kubernetes port forward', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storage.clear();
  });
  afterEach(() => stopPortForward(target));

  it('opens kubectl on a free local port and reuses it', async () => {
    const child = mockSpawn();
    const first = ensurePortForward(target);
    // The line can arrive in pieces
    child.stdout.emit('data', Buffer.from('Forwarding from 127.0.0.1:543'));
    child.stdout.emit('data', Buffer.from('21 -> 8080\n'));

    expect(await first).toBe(54_321);
    expect(await ensurePortForward({ ...target })).toBe(54_321);
    expect(getForwardedPort(target)).toBe(54_321);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(spawn).mock.calls[0][1]).toEqual([
      'port-forward',
      'service/orders',
      ':8080',
      '--address=127.0.0.1',
      '--context=dev',
      '--namespace=shop',
    ]);
  });

  it('opens a new port forward after the previous one ended', async () => {
    const firstChild = mockSpawn();
    const first = ensurePortForward(target);
    firstChild.stdout.emit('data', Buffer.from('Forwarding from 127.0.0.1:1111 -> 8080\n'));
    await first;
    firstChild.emit('close', 1);
    expect(getForwardedPort(target)).toBeNull();

    const secondChild = mockSpawn();
    const second = ensurePortForward(target);
    secondChild.stdout.emit('data', Buffer.from('Forwarding from 127.0.0.1:2222 -> 8080\n'));
    expect(await second).toBe(2222);
  });

  it('reports the error of kubectl', async () => {
    const child = mockSpawn();
    const result = ensurePortForward(target);
    child.stderr.emit('data', Buffer.from('Error from server (NotFound): services "orders" not found\n'));
    child.emit('close', 1);
    await expect(result).rejects.toThrow('services "orders" not found');
  });

  it('explains a missing kubectl', async () => {
    const child = mockSpawn();
    const result = ensurePortForward(target);
    child.emit('error', Object.assign(new Error('spawn kubectl ENOENT'), { code: 'ENOENT' }));
    await expect(result).rejects.toThrow('kubectl was not found');
  });

  it('rejects an incomplete target without starting kubectl', async () => {
    await expect(ensurePortForward({ ...target, resourceName: '' })).rejects.toThrow('select a service or pod');
    await expect(ensurePortForward({ ...target, port: 70_000 })).rejects.toThrow('select a port');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('never hands a kube config to kubectl that the user has not approved', async () => {
    const kubeConfigPath = '/repo/from-a-collection.yaml';
    await expect(ensurePortForward({ ...target, kubeConfigPath })).rejects.toThrow('has not been approved');
    await expect(getContexts({ type: 'kubernetes', kubeConfigPath })).rejects.toThrow('has not been approved');
    expect(spawn).not.toHaveBeenCalled();
    expect(execFile).not.toHaveBeenCalled();

    approveKubeConfig(kubeConfigPath);
    mockExecFile('{"contexts":null}');
    expect(await getContexts({ type: 'kubernetes', kubeConfigPath })).toEqual([]);
    expect(vi.mocked(execFile).mock.calls[0][1]).toContain(`--kubeconfig=${kubeConfigPath}`);
  });

  it('lists contexts with their default namespace', async () => {
    mockExecFile(
      JSON.stringify({
        'current-context': 'dev',
        'contexts': [
          { name: 'dev', context: { namespace: 'shop' } },
          { name: 'prod', context: {} },
        ],
      }),
    );
    expect(await getContexts({ type: 'kubernetes' })).toEqual([
      { name: 'dev', namespace: 'shop', isCurrent: true },
      { name: 'prod', namespace: 'default', isCurrent: false },
    ]);
  });

  it('lists pods or services depending on the target type', async () => {
    mockExecFile('');
    await getResources({ ...target, resourceType: 'pod' });
    mockExecFile('');
    await getResources(target);
    expect(vi.mocked(execFile).mock.calls.map(([, args]) => args?.[1])).toEqual(['pods', 'services']);
  });

  it('parses resources with named, unnamed and no ports', () => {
    expect(parseResources('orders\t8080:http,9090:,\nworker\t\n')).toEqual([
      {
        name: 'orders',
        ports: [
          { port: 8080, name: 'http' },
          { port: 9090, name: '' },
        ],
      },
      { name: 'worker', ports: [] },
    ]);
  });

  it.each([
    ['http://orders/path', 'orders:80:127.0.0.1:5000'],
    ['https://orders.shop.svc/path?a=b', 'orders.shop.svc:443:127.0.0.1:5000'],
    ['http://orders:8080', 'orders:8080:127.0.0.1:5000'],
    ['http://[::1]:8080', '[::1]:8080:127.0.0.1:5000'],
  ])('reroutes only the host and port of %s', (url, expected) => {
    expect(buildConnectTo(url, 5000)).toBe(expected);
  });
});
