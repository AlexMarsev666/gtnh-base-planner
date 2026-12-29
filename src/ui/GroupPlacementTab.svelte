<script lang="ts">
  import { site, sitePipes, siteCables } from '../state/site';
  import { siteBuild, siteBusy } from './sitePipeline';
  import { updateSite } from './siteActions';
  import { snapshot, withLock } from '../model/site/locks';
  import { siteToJson } from '../share/siteCodec';
  import { notify } from './notices';
  import { t } from '../i18n/en';
  import type { PlacedGroup } from '../model/site/buildTypes';
  import type { SiteGroup } from '../model/site/types';
  import { SITE_MAX_ELEVATION, SITE_MAX_SIZE } from '../share/siteCodec';
  import NudgePad from './NudgePad.svelte';
  import NumberStepper from './NumberStepper.svelte';
  import { patchGroup, rotateSelected, setSelectedOrigin } from './siteEditing';

  /** The Placement tab of the group inspector: position, elevation and turn. */
  interface Props {
    group: SiteGroup;
    placed: PlacedGroup | undefined;
  }
  let { group, placed }: Props = $props();

  const ready = $derived(
    placed?.build &&
      placed.placement &&
      $siteBuild.of === $site &&
      !$siteBuild.pending &&
      !$siteBusy &&
      $sitePipes &&
      $siteCables,
  );
  function setLock(value: string) {
    try {
      const next = withLock(
        $site,
        group.id,
        value === 'free' ? undefined : snapshot(placed!, value === 'built' ? 'built' : 'layout'),
      );
      siteToJson(next);
      updateSite(() => next);
    } catch {
      notify(t.site.lockFailed);
    }
  }
  const footprint = $derived(
    placed ? ([placed.max[0] - placed.min[0], placed.max[2] - placed.min[2]] as const) : null,
  );

  function commitOrigin(axis: 0 | 1, text: string) {
    const n = Number(text.trim());
    if (text.trim() !== '' && Number.isFinite(n)) setSelectedOrigin(axis, n);
  }
  function commitElevation(text: string) {
    const n = Number(text.trim());
    if (text.trim() !== '' && Number.isFinite(n)) patchGroup(group.id, { elevation: n });
  }
</script>

<div class="sub">
  <p class="sub-title">
    <span>{t.site.placement}</span>{#if footprint}<span class="meta"
        >{t.site.footprint(footprint[0], footprint[1])}</span
      >{/if}
  </p>
  <label
    >{t.site.lock}
    <select
      data-testid="group-lock"
      value={group.lock?.mode ?? 'free'}
      onchange={(e) => {
        setLock(e.currentTarget.value);
        e.currentTarget.value = group.lock?.mode ?? 'free';
      }}
    >
      <option value="free">{t.site.free}</option>
      <option value="layout" disabled={!ready}>{t.site.layout}</option>
      <option value="built" disabled={!ready}>{t.site.built}</option>
    </select></label
  >
  {#if !ready}<p class="hint">{t.site.fullBuild}</p>{/if}
  <fieldset disabled={!!group.lock} class="placement">
    <NudgePad />
    <div class="coords">
      <label class="pair"
        ><span class="axis-x">{t.site.x}</span><NumberStepper
          value={String(group.origin[0])}
          label={t.site.x}
          min={-SITE_MAX_SIZE}
          max={2 * SITE_MAX_SIZE}
          testid="site-group-x"
          oncommit={(v) => commitOrigin(0, v)}
        /></label
      >
      <label class="pair"
        ><span class="axis-z">{t.site.z}</span><NumberStepper
          value={String(group.origin[1])}
          label={t.site.z}
          min={-SITE_MAX_SIZE}
          max={2 * SITE_MAX_SIZE}
          testid="site-group-z"
          oncommit={(v) => commitOrigin(1, v)}
        /></label
      >
      <label class="pair"
        ><span>{t.site.elevation}</span><NumberStepper
          value={String(group.elevation ?? 0)}
          label={t.site.elevation}
          min={0}
          max={SITE_MAX_ELEVATION}
          testid="site-group-elevation"
          oncommit={(v) => commitElevation(v)}
        /></label
      >
      <div class="row">
        <span>{t.site.turn} <span class="value">{t.site.rotation(group.rotation)}</span></span>
        <button class="link" data-testid="site-group-rotate" onclick={() => rotateSelected(1)}
          >{t.site.rotate}</button
        >
      </div>
    </div>
  </fieldset>
  <p class="hint">{t.site.placementHint}</p>
</div>

<style>
  .placement {
    border: 0;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: flex-start;
  }
  .coords {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .axis-x {
    color: var(--axis-x);
  }
  .axis-z {
    color: var(--axis-z);
  }
</style>
