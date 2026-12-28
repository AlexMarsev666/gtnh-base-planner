<script lang="ts">
  import { blockInfo } from '../data/blocks';
  import { FLOOR_BLOCKS } from '../data/floor';
  import { t } from '../i18n/en';
  import { ROUTING_STYLES } from '../model/site/types';
  import { site } from '../state/site';
  import { connectBelow } from '../state/store';
  import { updateSite, withFloor, withRouting } from './siteActions';
  import { ROUTING_DEPTHS, depthReduced, routingView } from './siteInspect';
  import { siteRouteInfo } from './sitePipeline';
  import SelectRow from './SelectRow.svelte';

  const routingState = $derived(routingView($site, $connectBelow));
  const routing = $derived(routingState.routing);
  const routingStyles = ROUTING_STYLES.map((v) => ({ value: v, label: t.site.routingStyles[v] }));
  const routingDepths = ROUTING_DEPTHS.map((d) => ({ value: String(d), label: String(d) }));
  function setStyle(v: string) {
    const style = ROUTING_STYLES.find((x) => x === v);
    if (style) updateSite((s) => withRouting(s, { ...routing, style }));
  }
  function setDepth(v: string) {
    const depth = ROUTING_DEPTHS.find((x) => String(x) === v);
    if (depth !== undefined) updateSite((s) => withRouting(s, { ...routing, depth }));
  }
  const floorOptions = [
    { value: '', label: t.site.floorNone },
    ...FLOOR_BLOCKS.map((id) => ({ value: id, label: blockInfo(id).name })),
  ];
  const routeStats = $derived($siteRouteInfo?.routeStats);
</script>

<ul class="rows">
  <SelectRow
    label={t.site.routingStyle}
    value={routing.style}
    options={routingStyles}
    segmented
    testid="site-routing-style"
    onchange={setStyle}
  />
  <SelectRow
    label={t.site.routingDepth}
    value={String(routing.depth)}
    options={routingDepths}
    testid="site-routing-depth"
    onchange={setDepth}
  />
  <SelectRow
    label={t.site.floor}
    value={$site.floor ?? ''}
    options={floorOptions}
    testid="site-floor"
    onchange={(v) => updateSite((s) => withFloor(s, v || undefined))}
  />
</ul>
<p class="hint">{t.site.routingDepthHint}</p>
{#if $site.floor}<p class="hint">{t.site.floorHint}</p>{/if}
{#if $siteRouteInfo && depthReduced($siteRouteInfo.routing.depth, $siteRouteInfo.depthUsed)}
  <p class="hint warn" data-testid="site-depth-reduced">
    {t.site.routingDepthUsed($siteRouteInfo.routing.depth, $siteRouteInfo.depthUsed)}
  </p>
{/if}
{#if routeStats}
  <p class="hint" data-testid="site-route-stats">
    {t.site.routeStats(
      routeStats.length,
      routeStats.bends,
      routeStats.underground.reduce((a, b) => a + b, 0),
    )}
  </p>
  {#if routeStats.underground.length > 1}
    <p class="hint" data-testid="site-route-levels">
      {t.site.routeStatsLevels(routeStats.underground)}
    </p>
  {/if}
  {#if routeStats.surfaceTrunk + routeStats.surfaceStub > 0}
    <p class="hint" data-testid="site-route-surface">
      {t.site.routeStatsSurface(routeStats.surfaceTrunk, routeStats.surfaceStub)}
    </p>
  {/if}
{/if}
{#if routingState.legacy}
  <p class="hint" data-testid="site-routing-legacy">{t.site.routingLegacy(routing.depth)}</p>
  <button
    class="btn primary"
    data-testid="site-use-neat"
    onclick={() => updateSite((s) => withRouting(s, routingState.neatOffer))}>{t.site.useNeat}</button
  >
{/if}

<style>
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .hint {
    margin: 8px 0 0;
  }
  .hint.warn {
    color: var(--text);
    border-left: 2px solid var(--pick);
    padding-left: 8px;
  }
</style>
