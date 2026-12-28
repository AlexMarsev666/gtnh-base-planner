<script lang="ts">
  import { t } from '../i18n/en';
  import type { MultiblockDef, PlanLimits } from '../model/multiblock/types';
  import { WALLSHARE_MODES } from '../model/plan/types';
  import { TIERS, type Tier } from '../model/core/types';
  import { allowedTiers } from '../model/tiers';
  import Buildability from './Buildability.svelte';
  import { coilChoices, glassChoices, validityLines, type ValidityLine } from './validityText';
  import { plan, selectedHatch, selectedUnits } from '../state/store';
  import {
    setCoil,
    setLimit,
    setMirror,
    setShareEnergy,
    setShareMaintenance,
    setGlassTier,
    setSize,
    setTier,
    setWallshare,
  } from './actions';
  import { LIMIT_MAX, LIMIT_MIN, formatLimit, parseLimit, parseSize } from './fields';
  import NumberStepper from './NumberStepper.svelte';
  import { mirrorDisabled } from './orientationText';
  import ToggleRow from './ToggleRow.svelte';
  import HatchSettings from './HatchSettings.svelte';
  import { hatchKeyAt } from './hatchTierRows';
  import { build } from './pipeline';
  import SelectRow from './SelectRow.svelte';
  import { addPlanToSite } from './siteCommands';

  interface Props {
    def: MultiblockDef | undefined;
    onclose: () => void;
  }
  let { def, onclose }: Props = $props();

  const axes: { axis: keyof PlanLimits; label: string }[] = [
    { axis: 'x', label: t.limitX },
    { axis: 'y', label: t.limitY },
    { axis: 'z', label: t.limitZ },
  ];

  const mirrorLocked = $derived(mirrorDisabled(def, !!$plan.mirror));
  const resize = $derived(def?.resize);
  const sizeLabel = $derived(resize?.label === 'length' ? t.length : t.height);

  function commitSize(text: string) {
    const n = parseSize(text);
    if (n !== null) setSize(n);
  }

  const tiers = $derived(def ? allowedTiers(def) : []);
  const tierOptions = $derived([
    { value: '', label: t.anyTier },
    ...tiers.map((x) => ({ value: x, label: x })),
    // A loaded plan may name a tier this machine cannot take: show it, don't change it.
    ...($plan.tier && !tiers.includes($plan.tier)
      ? [{ value: $plan.tier, label: `${$plan.tier} ${t.notAllowed}` }]
      : []),
  ]);
  const wallshareOptions = WALLSHARE_MODES.map((m) => ({ value: m, label: t.wallshareModes[m] }));
  const fallback = $derived($build.wallshareFallback);

  const lines = $derived(
    validityLines(
      $build.validity,
      ($build.pack?.units ?? []).map((u) => u.id),
      $build.def,
    ),
  );
  /** Select the unit of a problem, and its hatch when it names one. */
  function pickProblem(line: ValidityLine) {
    selectedUnits.set([line.unitId]);
    const key = line.cell ? hatchKeyAt($build.scene?.hatches ?? [], line.cell) : null;
    selectedHatch.set(line.cell && key ? { key, cell: line.cell } : null);
  }
  const asTier = (v: string): Tier | undefined => TIERS.find((x) => x === v);

  function commitLimit(axis: keyof PlanLimits, text: string) {
    const v = parseLimit(text);
    if (v !== undefined) setLimit(axis, v);
  }
</script>

<aside class="drawer machine-settings" aria-label={t.settings} data-testid="settings">
  <div class="top">
    <span class="title">{t.settings}</span>
    <button class="link" onclick={onclose}>{t.close}</button>
  </div>

  <button class="btn primary block add-to-site" data-testid="add-to-site" onclick={addPlanToSite}
    >{t.site.addToSite}</button
  >

  <section>
    <h2>{t.machine}</h2>
    <ul class="rows">
      {#if tiers.length}
        <SelectRow
          label={t.tier}
          title={t.tierHint}
          value={$plan.tier ?? ''}
          options={tierOptions}
          testid="machine-tier"
          onchange={(v) => setTier(asTier(v))}
        />
      {/if}
      {#if def?.glassTierLimits}
        <SelectRow
          label={t.validity.glass}
          title={t.validity.glassHint}
          value={$plan.glassTier ?? ''}
          options={glassChoices(def, $plan.glassTier)}
          testid="machine-glass"
          onchange={(v) => setGlassTier(asTier(v))}
        />
      {/if}
      {#if def?.coils}
        <SelectRow
          label={t.coil}
          title={t.coilHint}
          value={$plan.coil ?? ''}
          options={coilChoices(def)}
          testid="machine-coil"
          onchange={(v) => setCoil(v || undefined)}
        />
      {/if}
      <ToggleRow
        on={!!$plan.mirror}
        label={t.mirror}
        title={t.mirrorHint}
        disabled={mirrorLocked}
        hint={t.mirrorForbidden}
        testid="toggle-mirror"
        ontoggle={() => setMirror(!$plan.mirror)}
      />
      <SelectRow
        label={t.wallshare}
        title={t.wallshareHint}
        value={$plan.wallshare ?? 'auto'}
        options={wallshareOptions}
        testid="wallshare"
        onchange={(v) => {
          const mode = WALLSHARE_MODES.find((m) => m === v);
          if (mode) setWallshare(mode);
        }}
      />
      {#if def?.wallshare}
        <ToggleRow
          on={!!$plan.shareMaintenance}
          label={t.shareMaintenance}
          title={t.shareMaintenanceHint}
          testid="toggle-share-maintenance"
          ontoggle={() => setShareMaintenance(!$plan.shareMaintenance)}
        />
        <ToggleRow
          on={!!$plan.shareEnergy}
          label={t.shareEnergy}
          title={t.shareEnergyHint}
          testid="toggle-share-energy"
          ontoggle={() => setShareEnergy(!$plan.shareEnergy)}
        />
      {/if}
    </ul>
    {#if fallback}
      <p class="hint" data-testid="wallshare-fallback">
        {t.wallshareFallback(fallback.wanted, fallback.used, fallback.reason)}
      </p>
    {/if}
  </section>

  {#if $build.pack}
    <section>
      <h2>{t.validity.title}</h2>
      <Buildability errors={lines.errors} hints={lines.hints} onpick={pickProblem} />
    </section>
  {/if}

  {#if resize}
    <section>
      <h2>{t.size}</h2>
      <label class="limit">
        <span>{sizeLabel}</span>
        <NumberStepper
          value={String($plan.size ?? resize.default)}
          label={sizeLabel}
          min={resize.min}
          max={resize.max}
          testid="size"
          oncommit={commitSize}
        />
      </label>
      <p class="hint">{t.sizeHint(resize.min, resize.max)}</p>
    </section>
  {/if}

  <section>
    <h2>{t.limits}</h2>
    <div class="limits">
      {#each axes as a (a.axis)}
        <label class="limit">
          <span>{a.label}</span>
          <NumberStepper
            value={formatLimit($plan.limits[a.axis])}
            label={a.label}
            min={LIMIT_MIN}
            max={LIMIT_MAX}
            empty
            placeholder={t.unlimited}
            testid={`limit-${a.axis}`}
            oncommit={(text) => commitLimit(a.axis, text)}
          />
        </label>
      {/each}
    </div>
    <p class="hint">{t.limitsHint}</p>
    {#if $plan.manualUnits}<p class="hint">{t.manualNote}</p>{/if}
  </section>

  <HatchSettings {def} tiered={tiers.length > 0} />
</aside>

<style>
  .drawer {
    width: 300px;
  }
  .add-to-site {
    margin-top: 4px;
  }
  .limits {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 22px;
  }
  .limit {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .limit > span {
    white-space: nowrap;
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
  }
</style>
