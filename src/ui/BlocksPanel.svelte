<script lang="ts">
  import { site, sitePipes, siteCables } from '../state/site';
  import { siteBuildInView, siteBusy } from './sitePipeline';
  import { layers } from '../i18n/layers';
  let building = $state(false);
  const ready = $derived(
    $siteBuildInView.of === $site &&
      !$siteBuildInView.pending &&
      !$siteBusy &&
      $sitePipes &&
      $siteCables &&
      $siteBuildInView.build,
  );

  import { t } from '../i18n/en';
  import { matchesQuery, requiredBlocks, sortBom, tickedLast, type BomTiers, type IoRow } from '../model/bom';
  import type { PlanState } from '../model/plan/types';
  import type { SceneModel } from '../model/render/types';
  import { checked as legacy, cycleSort, sortMode } from '../state/checklist';
  import {
    gathered,
    siteProject,
    machineProject,
    migrated,
    finishMigration,
    storageFailed,
  } from '../state/projects';
  import { materials as l } from '../i18n/materials';
  import { blockIconFaces } from './catalogView';
  import { blockIcon } from './icons';
  import { planBom } from './pipeline';

  interface Props {
    scene: SceneModel | null;
    /** The machine plan, whose machine and hatch tiers the list shows (the template view passes none). */
    tiers?: Pick<PlanState, 'tier' | 'hatchTiers'>;
    /** The template's hatch and machine tiers (see `siteBomTiers`); the machine view passes `tiers`. */
    siteTiers?: BomTiers;
    onclose: () => void;
  }
  let { scene, tiers, siteTiers, onclose }: Props = $props();

  const bom = $derived(
    sortBom(
      scene
        ? tiers
          ? planBom(scene, tiers)
          : requiredBlocks(scene, undefined, siteTiers)
        : { blocks: [], io: [], totalBlocks: 0 },
      $sortMode,
    ),
  );
  const project = $derived(tiers ? machineProject : siteProject);
  const done = $derived(gathered(bom, $project.counts));
  const old = $derived([...bom.blocks, ...bom.io].filter((r) => $legacy.has(r.key)));
  function transfer() {
    project.change({
      counts: { ...Object.fromEntries(old.map((r) => [r.key, r.count])), ...$project.counts },
    });
    finishMigration();
  }
  const hasAnything = $derived(bom.blocks.length > 0);

  let query = $state('');
  const tierName = (row: { label: string; anyTier: boolean }) =>
    row.anyTier ? `${row.label} ${t.bom.anyTier}` : row.label;
  // What is left to gather comes first; ticked rows sink to the bottom of their list.
  const blockRows = $derived(
    tickedLast(
      bom.blocks.filter((r) => matchesQuery(tierName(r), query)),
      done.checked,
    ),
  );
  const ioName = (row: IoRow) => row.label ?? t.bom.ioClass[row.io];
  const ioRows = $derived(
    tickedLast(
      bom.io.filter((r) => matchesQuery(`${t.bom.ioClass[r.io]} ${r.label ?? ''}`, query)),
      done.checked,
    ),
  );
  const searching = $derived(query.trim() !== '');
</script>

<aside class="drawer" aria-label={t.bom.title} data-testid="blocks-panel">
  <div class="top">
    <span class="title">{t.bom.title}</span>
    <button class="link" onclick={onclose}>{t.close}</button>
  </div>

  {#if !tiers && hasAnything}
    <button class="btn" data-testid="build-layers" disabled={!ready} onclick={() => (building = true)}
      >{layers.title}</button
    >
    {#if !ready}<p class="hint">{t.site.fullBuild}</p>{:else if building}
      {#await import('./BuildLayers.svelte') then mod}
        <mod.default build={ready} close={() => (building = false)} />
      {/await}
    {/if}
  {/if}
  {#if hasAnything}
    <div class="controls">
      <button
        class="link"
        class:active={$sortMode !== 'grouped'}
        title={t.bom.sortHint}
        data-testid="bom-sort"
        onclick={cycleSort}>{t.bom.sort($sortMode)}</button
      >
      <span class="progress" title={t.bom.gathered(done.done, done.total)} data-testid="bom-progress"
        >{done.done}/{done.total}</span
      >
    </div>
    {#if $storageFailed}<p class="hint">{l.storage}</p>{/if}
    {#if !$migrated && old.length}
      <details>
        <summary>{l.legacy}</summary>
        {#each old as r}<div>{'io' in r ? ioName(r) : r.label} × {r.count}</div>{/each}
        <button class="link" onclick={transfer}>{l.transfer}</button>
        <button class="link" onclick={finishMigration}>{l.skip}</button>
      </details>
    {/if}
    {#if Object.keys($project.counts).length}
      <button class="link clear" data-testid="bom-clear" onclick={() => project.change({ counts: {} })}
        >{t.bom.clear}</button
      >
    {/if}
    <input
      class="field search"
      type="search"
      placeholder={t.bom.search}
      aria-label={t.bom.search}
      autocomplete="off"
      spellcheck="false"
      data-testid="bom-search"
      bind:value={query}
    />

    {#if searching && !blockRows.length && !ioRows.length}
      <p class="hint spaced" data-testid="bom-no-match">{t.bom.noMatches}</p>
    {/if}

    {#if blockRows.length}
      <section>
        <h2>{t.bom.blocks}</h2>
        <ul class="rows">
          {#each blockRows as row (row.key)}
            {@const name = tierName(row)}
            <li>
              <label class="row" class:done={done.checked.has(row.key)} data-testid="bom-row">
                <input
                  type="checkbox"
                  aria-label={t.bom.tick(name)}
                  data-testid="bom-check"
                  checked={done.checked.has(row.key)}
                  onchange={() => project.quantity(row.key, done.checked.has(row.key) ? 0 : row.count)}
                />
                <canvas
                  class="cube"
                  aria-hidden="true"
                  use:blockIcon={blockIconFaces(
                    row.blockId,
                    row.hatchKind ? { kind: row.hatchKind, base: row.baseBlockId } : undefined,
                  )}
                ></canvas>
                <span class="count">{row.count}</span>
                <span class="name">{name}</span>
              </label>
              <div class="quantity">
                <input
                  class="field"
                  aria-label={l.gathered(name)}
                  type="number"
                  min="0"
                  step="1"
                  value={$project.counts[row.key] ?? 0}
                  onchange={(e) => project.quantity(row.key, e.currentTarget.valueAsNumber)}
                />
                / {row.count} · {l.remaining(Math.max(0, row.count - ($project.counts[row.key] ?? 0)))}
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if ioRows.length || (!bom.io.length && !searching)}
      <section>
        <h2>{t.bom.io}</h2>
        {#if ioRows.length}
          <ul class="rows">
            {#each ioRows as row (row.key)}
              {@const name = ioName(row)}
              <li>
                <label class="row io" class:done={done.checked.has(row.key)} data-testid="bom-row">
                  <input
                    type="checkbox"
                    aria-label={t.bom.tick(name)}
                    data-testid="bom-check"
                    checked={done.checked.has(row.key)}
                    onchange={() => project.quantity(row.key, done.checked.has(row.key) ? 0 : row.count)}
                  />
                  <span class="count">{row.count}</span>
                  <span class="name">{name}</span>
                </label>
                <div class="quantity">
                  <input
                    class="field"
                    aria-label={l.gathered(name)}
                    type="number"
                    min="0"
                    step="1"
                    value={$project.counts[row.key] ?? 0}
                    onchange={(e) => project.quantity(row.key, e.currentTarget.valueAsNumber)}
                  />
                  / {row.count} · {l.remaining(Math.max(0, row.count - ($project.counts[row.key] ?? 0)))}
                </div>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="hint" data-testid="bom-io-off">{t.bom.ioOff}</p>
        {/if}
      </section>
    {/if}
  {:else}
    <p class="hint">{t.bom.empty}</p>
  {/if}
</aside>

<style>
  .quantity {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 0 8px 24px;
    color: var(--muted);
    font-size: 12px;
  }
  .quantity input {
    width: 72px;
    min-width: 0;
    padding: 3px 6px;
  }
  .drawer {
    width: 300px;
  }
  .controls {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
  .progress {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    cursor: default;
  }
  .search {
    display: block;
    width: 100%;
    margin-top: 14px;
    text-align: left;
  }
  .search::-webkit-search-cancel-button {
    display: none;
  }
  .spaced {
    margin-top: 20px;
  }
  .clear {
    display: block;
    margin-top: 10px;
  }
  section {
    margin-top: 28px;
  }
  h2 {
    margin: 0 0 10px;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 32px;
    cursor: pointer;
  }
  .row input {
    flex: none;
    margin: 0;
    accent-color: var(--text);
    cursor: pointer;
  }
  .cube {
    flex: none;
    width: 28px;
    height: 28px;
  }
  .count {
    flex: none;
    min-width: 2.2em;
    text-align: right;
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--text);
  }
  /* Ticked rows recede so what is left to gather stands out. */
  .row.done .count,
  .row.done .name {
    color: var(--muted);
    text-decoration: line-through;
  }
  .row.done .cube {
    opacity: 0.45;
  }
  .hint {
    margin: 0;
  }

  @media (max-width: 640px) {
    .drawer {
      width: auto;
    }
    .top {
      position: sticky;
      top: 0;
      background: var(--bg);
    }
    section {
      margin-top: 20px;
    }
  }
</style>
