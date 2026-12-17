import type { KubernetesPortForward } from 'insomnia-data';

import { useMutationWithAutoInvalidation } from '~/ui/hooks/use-mutations';
import { useServerQuery } from '~/ui/hooks/use-query';

const kubernetesKeys = {
  contexts: (kubeConfigPath = '') => ['kubernetes', 'contexts', kubeConfigPath],
  namespaces: (kubeConfigPath = '', context = '') => ['kubernetes', 'namespaces', kubeConfigPath, context],
  resources: ({
    kubeConfigPath = '',
    context = '',
    namespace = '',
    resourceType = 'service',
  }: KubernetesPortForward) => ['kubernetes', 'resources', kubeConfigPath, context, namespace, resourceType],
  forwardedPort: (target: KubernetesPortForward) => ['kubernetes', 'forwardedPort', target],
};

// Nothing notifies us about cluster changes. The lists are read again whenever the tab opens, and by its refresh button.
// No retries: failures are mostly a missing kubectl, an expired login or missing permissions, which a retry cannot fix.
const listOptions = { staleTime: 0, retry: false };

export const useKubernetesContexts = (target: KubernetesPortForward) =>
  useServerQuery<Awaited<ReturnType<typeof window.main.kubernetes.getContexts>>, Error>({
    queryKey: kubernetesKeys.contexts(target.kubeConfigPath),
    queryFn: () => window.main.kubernetes.getContexts(target),
    ...listOptions,
  });

export const useKubernetesNamespaces = (target: KubernetesPortForward) =>
  useServerQuery<string[], Error>({
    queryKey: kubernetesKeys.namespaces(target.kubeConfigPath, target.context),
    queryFn: () => window.main.kubernetes.getNamespaces(target),
    enabled: Boolean(target.context),
    ...listOptions,
  });

export const useKubernetesResources = (target: KubernetesPortForward) =>
  useServerQuery<Awaited<ReturnType<typeof window.main.kubernetes.getResources>>, Error>({
    queryKey: kubernetesKeys.resources(target),
    queryFn: () => window.main.kubernetes.getResources(target),
    enabled: Boolean(target.context && target.namespace),
    ...listOptions,
  });

// Live state of a process owned by the main process: sending a request opens it, and it can end at any time
export const useForwardedPort = (target: KubernetesPortForward) =>
  useServerQuery<number | null, Error>({
    queryKey: kubernetesKeys.forwardedPort(target),
    queryFn: () => window.main.kubernetes.getForwardedPort(target),
    staleTime: 0,
    refetchInterval: 2000,
  });

export const useStopPortForward = () =>
  useMutationWithAutoInvalidation({
    client: 'server',
    mutationFn: (target: KubernetesPortForward) => window.main.kubernetes.stopPortForward(target),
    invalidates: (_, target) => [kubernetesKeys.forwardedPort(target)],
  });
