import { dialog } from 'electron';
import type { KubernetesPortForward } from 'insomnia-data';

import {
  approveKubeConfig,
  getContexts,
  getForwardedPort,
  getNamespaces,
  getResources,
  type KubernetesContext,
  type KubernetesResource,
  stopPortForward,
} from '../network/kubernetes';
import { ipcMainHandle } from './electron';

export interface kubernetesBridgeAPI {
  selectKubeConfig: () => Promise<string | null>;
  getContexts: (target: KubernetesPortForward) => Promise<KubernetesContext[]>;
  getNamespaces: (target: KubernetesPortForward) => Promise<string[]>;
  getResources: (target: KubernetesPortForward) => Promise<KubernetesResource[]>;
  getForwardedPort: (target: KubernetesPortForward) => Promise<number | null>;
  stopPortForward: (target: KubernetesPortForward) => Promise<void>;
}

export function registerKubernetesHandlers() {
  // The dialog is opened here rather than in the renderer, so that only a real user choice can approve a file
  ipcMainHandle('kubernetes.selectKubeConfig', async () => {
    const { filePaths, canceled } = await dialog.showOpenDialog({
      title: 'Select kube config',
      buttonLabel: 'Select',
      properties: ['openFile', 'showHiddenFiles'],
    });
    if (canceled || !filePaths[0]) {
      return null;
    }
    approveKubeConfig(filePaths[0]);
    return filePaths[0];
  });
  ipcMainHandle('kubernetes.getContexts', (_, target: KubernetesPortForward) => getContexts(target));
  ipcMainHandle('kubernetes.getNamespaces', (_, target: KubernetesPortForward) => getNamespaces(target));
  ipcMainHandle('kubernetes.getResources', (_, target: KubernetesPortForward) => getResources(target));
  ipcMainHandle('kubernetes.getForwardedPort', (_, target: KubernetesPortForward) => getForwardedPort(target));
  ipcMainHandle('kubernetes.stopPortForward', (_, target: KubernetesPortForward) => stopPortForward(target));
}
