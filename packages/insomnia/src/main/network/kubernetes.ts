import { type ChildProcess, execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

import type { KubernetesPortForward, PortForward } from 'insomnia-data';

import { invariant } from '~/common/utils/invariant';

import { getElectronStorage } from '../electron-storage';

export const APPROVED_KUBE_CONFIGS_STORAGE_KEY = 'approvedKubeConfigs';

const LIST_TIMEOUT_MS = 20_000;
const START_TIMEOUT_MS = 30_000;

export interface KubernetesContext {
  name: string;
  namespace: string;
  isCurrent: boolean;
}
export interface KubernetesResource {
  name: string;
  ports: { port: number; name: string }[];
}
interface ActivePortForward {
  child: ChildProcess;
  ready: Promise<number>;
  localPort: number | null;
}

const activePortForwards = new Map<string, ActivePortForward>();

export const isKubernetesPortForward = (portForward?: PortForward): portForward is KubernetesPortForward =>
  Boolean(portForward && 'type' in portForward && portForward.type === 'kubernetes');

const getApprovedKubeConfigs = (): string[] => {
  try {
    return getElectronStorage().getItem<string[]>(APPROVED_KUBE_CONFIGS_STORAGE_KEY, []) ?? [];
  } catch {
    // inso has no Electron storage, and nobody to approve a file there
    return [];
  }
};

export const approveKubeConfig = (kubeConfigPath: string) => {
  const approved = getApprovedKubeConfigs();
  if (!approved.includes(kubeConfigPath)) {
    getElectronStorage().setItem(APPROVED_KUBE_CONFIGS_STORAGE_KEY, [...approved, kubeConfigPath]);
  }
};

// A kube config can name any executable as its credential plugin. The path may come from an imported or synced
// collection, so only files the user picked on this machine are ever handed to kubectl.
const getTargetArgs = ({ kubeConfigPath, context, namespace }: KubernetesPortForward) => {
  invariant(
    !kubeConfigPath || getApprovedKubeConfigs().includes(kubeConfigPath),
    `The kube config "${kubeConfigPath}" has not been approved on this machine. Choose the file in the Port Forward tab, or use the default kube config.`,
  );
  return [
    ...(kubeConfigPath ? [`--kubeconfig=${kubeConfigPath}`] : []),
    ...(context ? [`--context=${context}`] : []),
    ...(namespace ? [`--namespace=${namespace}`] : []),
  ];
};

// Apps started from the Finder or a desktop launcher do not get the PATH of the user's shell, which would hide both
// kubectl and the credential plugins it starts.
const getKubectlEnv = (): NodeJS.ProcessEnv => {
  if (process.platform === 'win32') {
    return process.env;
  }
  const home = os.homedir();
  const extraPaths = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.local/bin'),
    path.join(home, 'bin'),
    path.join(home, '.krew/bin'),
    path.join(home, 'google-cloud-sdk/bin'),
  ];
  return { ...process.env, PATH: [process.env.PATH, ...extraPaths].filter(Boolean).join(path.delimiter) };
};

const toKubectlError = (error: Error & { code?: unknown }, stderr = '') => {
  if (error.code === 'ENOENT') {
    return new Error('kubectl was not found. Install it and make sure it is on your PATH.');
  }
  return new Error(stderr.trim() || error.message);
};

const runKubectl = (args: string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      'kubectl',
      args,
      { env: getKubectlEnv(), timeout: LIST_TIMEOUT_MS, maxBuffer: 50 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        reject(
          error.killed ? new Error('Timed out waiting for the Kubernetes cluster') : toKubectlError(error, stderr),
        );
      },
    );
  });

export const getContexts = async ({ kubeConfigPath }: KubernetesPortForward): Promise<KubernetesContext[]> => {
  const args = getTargetArgs({ type: 'kubernetes', kubeConfigPath });
  const config = JSON.parse(await runKubectl(['config', 'view', '--output=json', ...args]));
  const contexts: { name: string; context?: { namespace?: string } }[] = config.contexts ?? [];
  return contexts.map(({ name, context }) => ({
    name,
    namespace: context?.namespace || 'default',
    isCurrent: name === config['current-context'],
  }));
};

export const getNamespaces = async ({ kubeConfigPath, context }: KubernetesPortForward): Promise<string[]> => {
  const args = getTargetArgs({ type: 'kubernetes', kubeConfigPath, context });
  const output = await runKubectl([
    'get',
    'namespaces',
    '--output=jsonpath={range .items[*]}{.metadata.name}{"\\n"}{end}',
    ...args,
  ]);
  return output.split('\n').filter(Boolean);
};

/** Parses lines of `name<TAB>port:portName,port:portName,` */
export const parseResources = (output: string): KubernetesResource[] =>
  output
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [name, ports = ''] = line.split('\t');
      return {
        name,
        ports: ports
          .split(',')
          .filter(Boolean)
          .map(entry => {
            const [port, portName = ''] = entry.split(':');
            return { port: Number(port), name: portName };
          }),
      };
    });

export const getResources = async (target: KubernetesPortForward): Promise<KubernetesResource[]> => {
  const [resource, ports] =
    target.resourceType === 'pod'
      ? ['pods', '{range .spec.containers[*].ports[*]}{.containerPort}:{.name},{end}']
      : ['services', '{range .spec.ports[*]}{.port}:{.name},{end}'];
  const output = await runKubectl([
    'get',
    resource,
    `--output=jsonpath={range .items[*]}{.metadata.name}{"\\t"}${ports}{"\\n"}{end}`,
    ...getTargetArgs(target),
  ]);
  return parseResources(output);
};

const getKey = ({ kubeConfigPath, context, namespace, resourceType, resourceName, port }: KubernetesPortForward) =>
  JSON.stringify([kubeConfigPath || '', context || '', namespace || '', resourceType || 'service', resourceName, port]);

export const describePortForward = ({ context, namespace, resourceType, resourceName, port }: KubernetesPortForward) =>
  [context, namespace, `${resourceType || 'service'}/${resourceName}:${port}`].filter(Boolean).join('/');

const startPortForward = (key: string, target: KubernetesPortForward): ActivePortForward => {
  const child = spawn(
    'kubectl',
    [
      'port-forward',
      `${target.resourceType || 'service'}/${target.resourceName}`,
      // An empty local port lets kubectl pick a free one
      `:${target.port}`,
      '--address=127.0.0.1',
      ...getTargetArgs(target),
    ],
    { env: getKubectlEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );

  const forward: ActivePortForward = { child, localPort: null, ready: Promise.resolve(0) };
  const forget = () => {
    if (activePortForwards.get(key) === forward) {
      activePortForwards.delete(key);
    }
  };
  forward.ready = new Promise<number>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const fail = (error: Error) => {
      clearTimeout(timer);
      forget();
      reject(error);
    };
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`Timed out opening a port forward to ${describePortForward(target)}. ${stderr.trim()}`.trim()));
    }, START_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      // Later output only reports handled connections, but has to be consumed to not block kubectl
      if (forward.localPort) {
        return;
      }
      stdout += chunk.toString();
      const match = stdout.match(/Forwarding from 127\.0\.0\.1:(\d+) ->/);
      if (match) {
        clearTimeout(timer);
        forward.localPort = Number(match[1]);
        resolve(forward.localPort);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', error => fail(toKubectlError(error)));
    // Also runs when the pod goes away later on, so that the next request opens a new port forward
    child.on('close', () => fail(new Error(stderr.trim() || 'kubectl port-forward stopped unexpectedly')));
  });
  return forward;
};

const stopAllPortForwards = () => {
  activePortForwards.forEach(({ child }) => child.kill());
  activePortForwards.clear();
};
let isExitHandlerRegistered = false;

/** Opens the port forward, or reuses the open one, and resolves to its local port. It stays open until the app quits. */
export const ensurePortForward = async (target: KubernetesPortForward): Promise<number> => {
  const { resourceName, port } = target;
  invariant(resourceName, 'Port forward: select a service or pod in the Port Forward tab');
  invariant(
    port && Number.isInteger(port) && port > 0 && port <= 65_535,
    'Port forward: select a port between 1 and 65535 in the Port Forward tab',
  );

  const key = getKey(target);
  let forward = activePortForwards.get(key);
  if (!forward) {
    if (!isExitHandlerRegistered) {
      isExitHandlerRegistered = true;
      process.once('exit', stopAllPortForwards);
    }
    forward = startPortForward(key, target);
    activePortForwards.set(key, forward);
  }
  return forward.ready;
};

export const getForwardedPort = (target: KubernetesPortForward) =>
  activePortForwards.get(getKey(target))?.localPort ?? null;

export const stopPortForward = (target: KubernetesPortForward) => {
  const key = getKey(target);
  activePortForwards.get(key)?.child.kill();
  activePortForwards.delete(key);
};

/** The CURLOPT_CONNECT_TO entry that sends connections for the URL's host to the local end of the port forward */
export const buildConnectTo = (url: string, localPort: number) => {
  const { hostname, port, protocol } = new URL(url);
  return `${hostname}:${port || (protocol === 'https:' ? 443 : 80)}:127.0.0.1:${localPort}`;
};
