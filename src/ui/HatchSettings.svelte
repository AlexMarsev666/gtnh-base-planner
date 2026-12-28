<script lang="ts">
  import { t } from '../i18n/en';
  import type { MultiblockDef } from '../model/multiblock/types';
  import { TIERS } from '../model/core/types';
  import { tick } from 'svelte';
  import { plan, selectedHatch, selectedUnits } from '../state/store';
  import { resetColors, resetHatchTiers, setHatchColor, setHatchTier, toggleHatch } from './actions';
  import { hatchKindsOf } from './catalogView';
  import ToggleRow from './ToggleRow.svelte';
  import { UNTIERED, hatchTierOptions, hatchTierRows, unmatchedHatchTiers } from './hatchTierRows';
  import { build, mergeColors } from './pipeline';
  import SelectRow from './SelectRow.svelte';

  let { def, tiered }: { def: MultiblockDef | undefined; tiered: boolean } = $props();

  const kinds = $derived(def ? hatchKindsOf(def) : []);
  const colors = $derived(mergeColors($plan.colors));

  // Tiers of single hatches, for energy machines only (steam machines have no voltage tiers).
  let hatchTiersOpen = $state(false);
  const tierRows = $derived(hatchTierRows($build.scene?.hatches ?? [], $selectedUnits));
  const unmatched = $derived(unmatchedHatchTiers($plan.hatchTiers, $build.scene?.hatches ?? []));
  const hasTieredHatches = $derived($build.scene?.hatches.some((h) => !UNTIERED.includes(h.kind)));
  const hatchTierChoices = (kind: Parameters<typeof hatchTierOptions>[0]) => [
    { value: '', label: t.defaultTier },
    ...hatchTierOptions(kind).map((x) => ({ value: x, label: x })),
  ];
  // A hatch picked in the 3D view: open the list and bring its row into view.
  let tierList = $state<HTMLElement>();
  $effect(() => {
    if (!$selectedHatch) return;
    hatchTiersOpen = true;
    void tick().then(() => tierList?.querySelector('[data-emphasis]')?.scrollIntoView({ block: 'nearest' }));
  });
</script>

{#if kinds.length}
  <section>
    <h2>{t.hatches}</h2>
    <ul class="rows">
      {#each kinds as kind (kind)}
        {@const on = $plan.enabledHatches.includes(kind)}
        <ToggleRow
          {on}
          label={t.hatchKinds[kind]}
          testid={`hatch-${kind}`}
          ontoggle={() => toggleHatch(kind)}
        >
          {#snippet before()}
            <label class="swatch" style:background={colors[kind]} title={t.hatchColor(t.hatchKinds[kind])}>
              <input
                type="color"
                value={colors[kind]}
                aria-label={t.hatchColor(t.hatchKinds[kind])}
                onchange={(e) => setHatchColor(kind, e.currentTarget.value)}
              />
            </label>
          {/snippet}
        </ToggleRow>
      {/each}
    </ul>
    {#if Object.keys($plan.colors).length}
      <button class="link" onclick={resetColors}>{t.resetColors}</button>
    {/if}
  </section>
{/if}

{#if tiered && hasTieredHatches}
  <section>
    <h2>{t.hatchTiers}</h2>
    <button
      class="link"
      class:active={hatchTiersOpen}
      data-testid="hatch-tiers-toggle"
      onclick={() => (hatchTiersOpen = !hatchTiersOpen)}
      >{hatchTiersOpen ? t.hatchTiersHide : t.hatchTiersShow(tierRows.length)}</button
    >
    {#if hatchTiersOpen}
      {#if $selectedUnits.length}<p class="hint">{t.hatchTiersSelected}</p>{/if}
      {#if !tierRows.length}<p class="hint">{t.hatchTiersEmpty}</p>{/if}
      <ul class="rows tier-list" data-testid="hatch-tier-list" bind:this={tierList}>
        {#each tierRows as row (row.key)}
          <SelectRow
            label={t.hatchTierName(t.hatchKinds[row.kind], row.number)}
            value={$plan.hatchTiers?.[row.key] ?? ''}
            options={hatchTierChoices(row.kind)}
            testid={`hatch-tier-${row.key}`}
            emphasis={row.key === $selectedHatch?.key}
            onchange={(v) =>
              setHatchTier(
                row.key,
                TIERS.find((tier) => tier === v),
              )}
          />
        {/each}
      </ul>
      {#if $plan.hatchTiers}
        {#if unmatched}<p class="hint" data-testid="hatch-tiers-unmatched">
            {t.hatchTiersUnmatched(unmatched)}
          </p>{/if}
        <button class="link" onclick={resetHatchTiers}>{t.resetHatchTiers}</button>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .tier-list {
    max-height: 220px;
    overflow-y: auto;
  }
  .swatch {
    position: relative;
    width: 10px;
    height: 10px;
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
</style>
