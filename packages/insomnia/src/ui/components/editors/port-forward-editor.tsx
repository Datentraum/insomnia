import type { KubernetesPortForward, PortForward } from 'insomnia-data';
import React, { type FC, type ReactNode, useState } from 'react';
import {
  Button,
  ComboBox,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select,
  SelectValue,
  Toolbar,
} from 'react-aria-components';

import {
  useForwardedPort,
  useKubernetesContexts,
  useKubernetesNamespaces,
  useKubernetesResources,
  useStopPortForward,
} from '~/ui/hooks/data/use-kubernetes';

import { Icon } from '../icon';

interface Option {
  id: string;
  hint?: string;
}

const fieldClassName =
  'flex h-(--line-height-xs) w-full items-center justify-between gap-2 rounded-xs border border-solid border-(--hl-sm) bg-(--color-bg) text-sm text-(--color-font) transition-colors';
const buttonClassName =
  'flex h-(--line-height-xs) shrink-0 items-center justify-center gap-2 rounded-xs border border-solid border-(--hl-sm) px-3 text-sm text-(--color-font) ring-1 ring-transparent transition-all hover:bg-(--hl-xs) focus:ring-(--hl-md) focus:ring-inset disabled:opacity-30 aria-pressed:bg-(--hl-sm)';
const listItemClassName =
  'flex h-(--line-height-xs) w-full items-center gap-2 rounded-sm px-(--padding-md) whitespace-nowrap text-(--color-font) transition-colors hover:bg-(--hl-sm) focus:bg-(--hl-xs) focus:outline-hidden aria-selected:font-bold data-focused:bg-(--hl-xs)';
const popoverClassName =
  'min-w-(--trigger-width) overflow-y-auto rounded-md border border-solid border-(--hl-sm) bg-(--color-bg) text-sm shadow-lg select-none focus:outline-hidden';

/**
 * Suggests what the cluster offers but accepts any text: listing can be forbidden for a user who may still use a
 * namespace or service, and values can contain template tags.
 */
const SuggestField: FC<{
  label: string;
  value: string;
  options: Option[];
  placeholder?: string;
  isLoading?: boolean;
  error?: Error | null;
  isDisabled?: boolean;
  isValid?: (value: string) => boolean;
  onChange: (value: string) => void;
}> = ({ label, value, options, placeholder, isLoading, error, isDisabled, isValid, onChange }) => {
  const [inputValue, setInputValue] = useState(value);
  const [previousValue, setPreviousValue] = useState(value);
  if (value !== previousValue) {
    setPreviousValue(value);
    setInputValue(value);
  }

  const commit = (newValue: string) => {
    const trimmed = newValue.trim();
    if (isValid && !isValid(trimmed)) {
      setInputValue(value);
      return;
    }
    if (trimmed !== value) {
      onChange(trimmed);
    }
  };

  return (
    <ComboBox
      allowsCustomValue
      allowsEmptyCollection
      isDisabled={isDisabled}
      menuTrigger="focus"
      defaultItems={options}
      inputValue={inputValue}
      onInputChange={setInputValue}
      onSelectionChange={key => key !== null && commit(String(key))}
      onBlur={() => commit(inputValue)}
      className="flex min-w-0 flex-col gap-1"
    >
      <Label className="pt-0 text-sm text-(--hl)">{label}</Label>
      <div className={fieldClassName}>
        <Input placeholder={placeholder} className="w-full py-1 pl-2 placeholder:italic disabled:opacity-50" />
        <Button className="flex aspect-square h-full items-center justify-center">
          <Icon icon={isLoading ? 'spinner' : 'caret-down'} className={isLoading ? 'animate-spin' : ''} />
        </Button>
      </div>
      {error && <p className="text-xs break-words whitespace-pre-wrap text-(--color-danger)">{error.message}</p>}
      <Popover className={popoverClassName} placement="bottom start" offset={4}>
        <ListBox<Option>
          className="flex flex-col p-2 focus:outline-hidden"
          renderEmptyState={() => <p className="p-2 text-(--hl)">{isLoading ? 'Loading…' : 'No matches'}</p>}
        >
          {option => (
            <ListBoxItem textValue={option.id} className={listItemClassName}>
              <span className="truncate">{option.id}</span>
              {option.hint && <span className="text-(--hl)">{option.hint}</span>}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
};

const SelectField: FC<{
  ariaLabel: string;
  value: string;
  options: { id: string; name: string }[];
  className: string;
  onChange: (value: string) => void;
}> = ({ ariaLabel, value, options, className, onChange }) => (
  <Select aria-label={ariaLabel} selectedKey={value} onSelectionChange={key => key !== value && onChange(String(key))}>
    <Button className={className}>
      <SelectValue className="truncate" />
      <Icon icon="caret-down" />
    </Button>
    <Popover className={popoverClassName}>
      <ListBox items={options} className="flex flex-col p-2 focus:outline-hidden">
        {option => (
          <ListBoxItem textValue={option.name} className={listItemClassName}>
            {option.name}
          </ListBoxItem>
        )}
      </ListBox>
    </Popover>
  </Select>
);

const KubernetesForm: FC<{ value: KubernetesPortForward; onChange: (value: KubernetesPortForward) => void }> = ({
  value,
  onChange,
}) => {
  const contexts = useKubernetesContexts(value);
  const namespaces = useKubernetesNamespaces(value);
  const resources = useKubernetesResources(value);
  const { data: forwardedPort } = useForwardedPort(value);
  const stopPortForward = useStopPortForward();

  const resourceType = value.resourceType ?? 'service';
  const selectedResource = resources.data?.find(({ name }) => name === value.resourceName);
  const isFetching = contexts.isFetching || namespaces.isFetching || resources.isFetching;

  // Everything below a changed level belongs to the old one, so it is dropped
  const selectKubeConfig = (kubeConfigPath?: string) => onChange({ type: 'kubernetes', kubeConfigPath, resourceType });
  const selectNamespace = (namespace: string) =>
    onChange({ ...value, namespace, resourceName: undefined, port: undefined });

  return (
    <div className="flex max-w-2xl flex-col gap-4 p-4">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-(--hl)">Kube config</span>
        <div className="flex items-center gap-2">
          <span className={`${fieldClassName} truncate px-2`} title={value.kubeConfigPath}>
            {value.kubeConfigPath || 'Default ($KUBECONFIG or ~/.kube/config)'}
          </span>
          <Button
            className={buttonClassName}
            onPress={async () => {
              const kubeConfigPath = await window.main.kubernetes.selectKubeConfig();
              if (!kubeConfigPath) {
                return;
              }
              if (kubeConfigPath === value.kubeConfigPath) {
                // The same file was only approved, so the selection below stays valid
                contexts.refetch();
                return;
              }
              selectKubeConfig(kubeConfigPath);
            }}
          >
            Choose file
          </Button>
          {value.kubeConfigPath && (
            <Button className={buttonClassName} onPress={() => selectKubeConfig()}>
              Use default
            </Button>
          )}
          <Button
            aria-label="Refresh Kubernetes lists"
            className={buttonClassName}
            isDisabled={isFetching}
            onPress={() => {
              contexts.refetch();
              if (value.context) {
                namespaces.refetch();
              }
              if (value.context && value.namespace) {
                resources.refetch();
              }
            }}
          >
            <Icon icon="refresh" className={isFetching ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <SuggestField
          label="Context"
          value={value.context ?? ''}
          placeholder="Select a context"
          options={(contexts.data ?? []).map(({ name, isCurrent }) => ({ id: name, hint: isCurrent ? 'current' : '' }))}
          isLoading={contexts.isFetching}
          error={contexts.error}
          onChange={context =>
            onChange({
              type: 'kubernetes',
              kubeConfigPath: value.kubeConfigPath,
              resourceType,
              context,
              namespace: contexts.data?.find(({ name }) => name === context)?.namespace ?? 'default',
            })
          }
        />
        <SuggestField
          label="Namespace"
          value={value.namespace ?? ''}
          placeholder="Select a namespace"
          options={(namespaces.data ?? []).map(id => ({ id }))}
          isDisabled={!value.context}
          isLoading={namespaces.isFetching}
          error={namespaces.error}
          onChange={selectNamespace}
        />
      </div>
      <div className="grid grid-cols-[8rem_1fr_7rem] gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-(--hl)">Target</span>
          <SelectField
            ariaLabel="Target type"
            className={`${fieldClassName} px-2`}
            value={resourceType}
            options={[
              { id: 'service', name: 'Service' },
              { id: 'pod', name: 'Pod' },
            ]}
            onChange={type =>
              onChange({
                ...value,
                resourceType: type === 'pod' ? 'pod' : 'service',
                resourceName: undefined,
                port: undefined,
              })
            }
          />
        </div>
        <SuggestField
          label={resourceType === 'pod' ? 'Pod' : 'Service'}
          value={value.resourceName ?? ''}
          placeholder={`Select a ${resourceType}`}
          options={(resources.data ?? []).map(({ name, ports }) => ({
            id: name,
            hint: ports.map(({ port }) => port).join(', '),
          }))}
          isDisabled={!value.namespace}
          isLoading={resources.isFetching}
          error={resources.error}
          onChange={resourceName =>
            onChange({
              ...value,
              resourceName,
              port: resources.data?.find(({ name }) => name === resourceName)?.ports[0]?.port,
            })
          }
        />
        <SuggestField
          label="Port"
          value={value.port ? String(value.port) : ''}
          placeholder="Port"
          options={(selectedResource?.ports ?? []).map(({ port, name }) => ({ id: String(port), hint: name }))}
          isDisabled={!value.resourceName}
          isValid={input => input === '' || (/^\d+$/.test(input) && Number(input) > 0 && Number(input) <= 65_535)}
          onChange={input => onChange({ ...value, port: input ? Number(input) : undefined })}
        />
      </div>
      <div className="flex items-center gap-2 text-sm text-(--hl)">
        <span className={`h-2 w-2 shrink-0 rounded-full ${forwardedPort ? 'bg-green-500' : 'bg-(--hl-md)'}`} />
        {forwardedPort ? (
          <>
            <span>Connected via 127.0.0.1:{forwardedPort}</span>
            <Button className={buttonClassName} onPress={() => stopPortForward.mutate(value)}>
              Stop
            </Button>
          </>
        ) : (
          <span>The port forward opens when you send a request, and stays open until you quit Insomnia.</span>
        )}
      </div>
      <p className="text-sm text-(--hl)">
        Keep using the service&apos;s own address in the request URL, for example http://my-service/path. Connections to
        that host go through the port forward, whatever port the URL has.
      </p>
    </div>
  );
};

const Hint: FC<{ children: ReactNode }> = ({ children }) => (
  <p className="flex h-full w-full items-center justify-center p-4 text-center text-sm text-(--hl) select-none">
    {children}
  </p>
);

export const isPortForwardActive = (portForward?: PortForward) =>
  Boolean(portForward && 'type' in portForward && portForward.type === 'kubernetes');

export const PortForwardEditor: FC<{
  portForward?: PortForward;
  /** The collection is the top level, so it has no parent to inherit from */
  hideInherit?: boolean;
  onChange: (portForward: PortForward) => void;
}> = ({ portForward, hideInherit, onChange }) => {
  const config = portForward && 'type' in portForward ? portForward : null;
  const type = config?.type ?? (hideInherit ? 'none' : 'inherit');

  return (
    <>
      <Toolbar className="flex h-(--line-height-sm) w-full shrink-0 items-center border-b border-solid border-(--hl-md) px-2">
        <SelectField
          ariaLabel="Change port forward type"
          className="flex min-w-[17ch] items-center justify-between gap-2 rounded-xs px-4 py-1 text-sm font-bold text-(--hl) ring-1 ring-transparent transition-all hover:bg-(--hl-xs) focus:ring-(--hl-md) focus:ring-inset aria-pressed:bg-(--hl-sm)"
          value={type}
          options={[
            ...(hideInherit ? [] : [{ id: 'inherit', name: 'Inherit from parent' }]),
            { id: 'none', name: 'None' },
            { id: 'kubernetes', name: 'Kubernetes' },
          ]}
          onChange={newType => {
            if (newType === 'kubernetes') {
              onChange({ type: 'kubernetes' });
              return;
            }
            onChange(newType === 'none' ? { type: 'none' } : {});
          }}
        />
      </Toolbar>
      <div className="flex-1 overflow-y-auto">
        {config?.type === 'kubernetes' && <KubernetesForm value={config} onChange={onChange} />}
        {type === 'inherit' && (
          <Hint>Uses the port forward of the closest parent folder or the collection, if any.</Hint>
        )}
        {type === 'none' && <Hint>Requests connect directly, without a port forward.</Hint>}
      </div>
    </>
  );
};
