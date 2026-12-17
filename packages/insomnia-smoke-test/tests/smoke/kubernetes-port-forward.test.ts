import path from 'node:path';

import { expect } from '@playwright/test';

import { test } from '../../playwright/test';

// The app inherits this environment, so it finds the fake kubectl before a real one
const fakeKubectlFolder = path.resolve(__dirname, '../../fixtures/kubectl');
process.env.PATH = [fakeKubectlFolder, process.env.PATH].join(path.delimiter);

test.describe('Kubernetes port forward', () => {
  test.skip(process.platform === 'win32', 'The fake kubectl is a script with a shebang');
  test.slow(process.platform === 'darwin', 'Slow app start on these platforms');

  test('inherits from the collection and can be overridden by a request', async ({ page, insomnia }) => {
    const statusTag = page.locator('[data-testid="response-status-tag"]:visible');
    const requestPane = page.getByTestId('request-pane');
    const responsePane = page.getByTestId('response-pane');
    const selectSuggestion = async (field: string, option: string) => {
      const input = requestPane.getByRole('combobox', { name: field });
      // Scrolling closes an open list, so let it finish before the click opens the list
      await input.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await input.click();
      await page.getByRole('option', { name: option }).click();
    };

    await insomnia.projectPage.importFixture('kubernetes-port-forward-collection.yaml');

    await test.step('the request uses the port forward of the collection', async () => {
      await insomnia.navigationSidebar.clickRequestOrFolder('inherits from collection');
      await requestPane.getByRole('button', { name: 'Send' }).click();
      await expect.soft(statusTag).toContainText('200 OK');
      // The host of the URL still reaches the service
      await expect.soft(responsePane).toContainText('orders.invalid');
      await page.getByRole('tab', { name: 'Console' }).click();
      await expect.soft(responsePane).toContainText('Using Kubernetes port forward: dev/shop/service/orders:8080');
    });

    await test.step('"None" stops the inheritance', async () => {
      await insomnia.navigationSidebar.clickRequestOrFolder('connects directly');
      await requestPane.getByRole('button', { name: 'Send' }).click();
      await expect.soft(responsePane).toContainText('resolve host');
    });

    await test.step('a target can be selected on the request', async () => {
      await requestPane.getByRole('tab', { name: 'Port Forward' }).click();
      await requestPane.getByRole('button', { name: 'Change port forward type' }).click();
      await page.getByRole('option', { name: 'Kubernetes' }).click();

      await selectSuggestion('Context', 'dev');
      await expect.soft(requestPane.getByRole('combobox', { name: 'Namespace' })).toHaveValue('shop');

      await selectSuggestion('Service', 'orders');
      await expect.soft(requestPane.getByRole('combobox', { name: 'Port' })).toHaveValue('8080');

      await selectSuggestion('Port', '9090');
      await requestPane.getByRole('button', { name: 'Send' }).click();
      await expect.soft(statusTag).toContainText('200 OK');
    });

    await test.step('an open port forward can be stopped', async () => {
      await requestPane.getByRole('tab', { name: 'Port Forward' }).click();
      await expect.soft(requestPane.getByText('Connected via 127.0.0.1')).toBeVisible();
      await requestPane.getByRole('button', { name: 'Stop' }).click();
      await expect.soft(requestPane.getByText('Connected via 127.0.0.1')).toBeHidden();
    });
  });
});
