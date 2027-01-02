<script lang="ts">
  import { blockInfo } from '../data/blocks';
  import { getSingleMachine, singleMachineTiers } from '../data/single-machines';
  import { t } from '../i18n/en';
  import { TIERS } from '../model/core/types';
  import type { SitePort } from '../model/site/types';
  import { site, sitePort } from '../state/site';
  import NumberStepper from './NumberStepper.svelte';
  import ResourceIcon from './ResourceIcon.svelte';
  import SelectRow from './SelectRow.svelte';
  import ToggleRow from './ToggleRow.svelte';
  import { updateSite, withResourceColor, withResourceKind } from './siteActions';
  import {
    autoPlaceSelectedPort,
    frameSelected,
    patchPort,
    removeSelected,
    setSelectedPortCell,
  } from './siteEditing';
  import { matchMachines, tierChoices } from './siteInspect';
  import { resName } from './siteNames';
  import { siteBuildInView } from './sitePipeline';

  /** The selected boundary port: its resource, direction, block look, void flag, placement and removal. */
  interface Props {
    port: SitePort;
  }
  let { port }: Props = $props();

  const res = $derived($site.resources[port.resource]);
  const placed = $derived($siteBuildInView.build?.ports.find((p) => p.port.id === port.id)?.cell);
  const x = $derived(port.pos?.[0] ?? placed?.[0] ?? 0);
  const z = $derived(port.pos?.[1] ?? placed?.[2] ?? 0);
  const dirOptions = [
    { value: 'in', label: t.site.portIn },
    { value: 'out', label: t.site.portOut },
  ];
  const kindOptions = (['item', 'fluid', 'power'] as const).map((kind) => ({
    value: kind,
    label: t.site.kinds[kind],
  }));
  let pickingMachine = $state(false);
  let machineQuery = $state('');
  const machine = $derived(port.machine ? getSingleMachine(port.machine) : undefined);
  const matches = $derived(matchMachines(machineQuery));
  const blockName = $derived(
    machine?.name ?? (res ? blockInfo(`site.port.${res.kind}`).name : t.site.machineTypeAny),
  );
  const tierOptions = $derived(
    tierChoices(machine ? singleMachineTiers(machine.id) : [], port.tier, {
      any: t.site.tierAny,
      notAllowed: t.notAllowed,
    }),
  );

  function setDir(v: string) {
    if (v === 'in' || v === 'out') patchPort(port.id, { dir: v });
  }
  function setKind(v: string) {
    if (v === 'item' || v === 'fluid' || v === 'power')
      updateSite((s) => withResourceKind(s, port.resource, v));
  }
  function chooseMachine(id: string | null) {
    pickingMachine = false;
    machineQuery = '';
    patchPort(port.id, { machine: id });
  }
  function setTier(v: string) {
    patchPort(port.id, { tier: TIERS.find((x) => x === v) ?? null });
  }
  function commitCell(axis: 0 | 1, text: string) {
    const n = Number(text.trim());
    if (text.trim() !== '' && Number.isFinite(n)) setSelectedPortCell(axis, n);
  }
</script>

<section class="inspector" data-testid="site-port-inspector">
  <h2>{t.site.portInspector}</h2>
  <div class="head">
    <span class="lead">
      {#if res}<span class="res-icon"><ResourceIcon {res} size={20} /></span>{/if}
      <span class="name">{resName($site, port.resource)}</span>
      {#if res}<span class="meta">{t.site.kinds[res.kind]}</span>{/if}
    </span>
    <span class="acts">
      <button class="btn small" onclick={frameSelected}>{t.site.frame}</button>
      <button class="btn small" onclick={() => sitePort.set(null)}>{t.site.deselect}</button>
    </span>
  </div>

  <ul class="rows">
    <SelectRow
      label={t.site.portDirection}
      value={port.dir}
      options={dirOptions}
      segmented
      testid="site-port-dir"
      onchange={setDir}
    />
    {#if res}
      <SelectRow
        label={t.site.kind}
        value={res.kind}
        options={kindOptions}
        testid="site-port-kind"
        onchange={setKind}
      />
      <li class="row type">
        <span
          >{t.site.machineType}
          <span class="value" data-testid="site-port-machine-name">{blockName}</span></span
        >
        <button
          class="btn small"
          aria-expanded={pickingMachine}
          data-testid="site-port-machine-toggle"
          onclick={() => (pickingMachine = !pickingMachine)}>{t.site.replace}</button
        >
      </li>
      {#if pickingMachine}
        <li class="picker">
          <input
            class="field search"
            type="search"
            placeholder={t.site.machineSearch}
            aria-label={t.site.machineSearch}
            autocomplete="off"
            spellcheck="false"
            data-testid="site-port-machine-search"
            bind:value={machineQuery}
          />
          <ul class="list" data-testid="site-port-machine-list">
            {#if !machineQuery.trim()}
              <li>
                <button class="link" class:active={!port.machine} onclick={() => chooseMachine(null)}
                  >{t.site.portBlockDefault}</button
                >
              </li>
            {/if}
            {#each matches as m (m.id)}
              <li>
                <button class="link" class:active={m.id === port.machine} onclick={() => chooseMachine(m.id)}
                  >{m.name}</button
                >
              </li>
            {:else}
              <li class="hint">{t.site.machineNone}</li>
            {/each}
          </ul>
        </li>
      {/if}
      {#if machine}
        <SelectRow
          label={t.site.tier}
          value={port.tier ?? ''}
          options={tierOptions}
          testid="site-port-tier"
          onchange={setTier}
        />
      {/if}
      <li class="row">
        <span>{t.site.linkColor}</span>
        <span class="swatch" style:background={res.color}>
          <input
            type="color"
            value={res.color}
            aria-label={t.site.linkColor}
            data-testid="site-port-color"
            onchange={(e) => updateSite((s) => withResourceColor(s, port.resource, e.currentTarget.value))}
          />
        </span>
      </li>
    {/if}
    {#if port.dir === 'out'}
      <ToggleRow
        on={!!port.void}
        label={t.site.portVoid}
        title={t.site.portVoidHint}
        testid="site-port-void"
        ontoggle={() => patchPort(port.id, { void: !port.void })}
      />
    {/if}
  </ul>

  <div class="sub">
    <p class="sub-title">
      <span>{t.site.placement}</span>{#if !port.pos}<span class="meta">{t.site.portAuto}</span>{/if}
    </p>
    <div class="fields">
      <label class="pair"
        ><span>{t.site.x}</span><NumberStepper
          value={String(x)}
          label={t.site.x}
          min={0}
          max={$site.size[0] - 1}
          testid="site-port-x"
          oncommit={(v) => commitCell(0, v)}
        /></label
      >
      <label class="pair"
        ><span>{t.site.z}</span><NumberStepper
          value={String(z)}
          label={t.site.z}
          min={0}
          max={$site.size[1] - 1}
          testid="site-port-z"
          oncommit={(v) => commitCell(1, v)}
        /></label
      >
      {#if port.pos}
        <button class="btn small" data-testid="site-port-auto" onclick={autoPlaceSelectedPort}
          >{t.site.portAutoPlace}</button
        >
      {/if}
    </div>
    <p class="hint">{t.site.portPlacementHint}</p>
  </div>

  <div class="row foot">
    <button class="btn danger" data-testid="site-port-remove" onclick={removeSelected}
      >{t.site.removePort}</button
    >
  </div>
</section>

<style>
  .inspector {
    margin-top: 32px;
    padding-bottom: 20px;
    border-bottom: 1px solid var(--line);
  }
  h2 {
    margin: 0 0 12px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .lead {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--text);
  }
  .res-icon {
    flex: none;
    display: flex;
  }
  .acts {
    display: flex;
    gap: 6px;
    flex: none;
  }
  .rows {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 26px;
  }
  .type {
    justify-content: space-between;
  }
  .picker {
    padding: 4px 0 6px;
  }
  .search {
    width: 100%;
    text-align: left;
    margin: 0 0 4px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 180px;
    overflow-y: auto;
  }
  .swatch {
    position: relative;
    width: 14px;
    height: 14px;
    flex: none;
    cursor: pointer;
  }
  .swatch input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
    border: 0;
    padding: 0;
  }
  .sub {
    margin-top: 20px;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    margin: 6px 0;
  }
  .pair {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pair > span {
    white-space: nowrap;
  }
  .hint {
    margin: 8px 0 0;
  }
  .foot {
    margin-top: 16px;
    justify-content: flex-start;
  }
</style>
