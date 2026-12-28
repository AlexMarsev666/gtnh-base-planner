<script lang="ts">
  import { t } from '../i18n/en';
  import type { SiteNet } from '../model/site/buildTypes';
  import { isolate, site, siteNet } from '../state/site';
  import ResourceIcon from './ResourceIcon.svelte';
  import ToggleRow from './ToggleRow.svelte';
  import { updateSite, withResourceColor } from './siteActions';
  import { resName } from './siteNames';

  /** The selected net (a clicked pipe or cable): its resource, route, colour and highlight. */
  interface Props {
    net: SiteNet;
  }
  let { net }: Props = $props();

  const res = $derived($site.resources[net.resource]);
  const route = $derived(net.route);

  function deselect() {
    siteNet.set(null);
    isolate.update((key) => (key === net.resource ? null : key));
  }
</script>

<section class="inspector" data-testid="site-net-inspector">
  <h2>{t.site.netInspector}</h2>
  <div class="head">
    <span class="lead">
      {#if res}<span class="res-icon"><ResourceIcon {res} size={20} /></span>{/if}
      <span class="name">{resName($site, net.resource)}</span>
      <span class="meta">{t.site.kinds[net.kind]}</span>
    </span>
    <span class="acts">
      <button class="btn small" onclick={deselect}>{t.site.deselect}</button>
    </span>
  </div>

  {#if route}
    <p class="stats" data-testid="site-net-stats">
      {t.site.netStats(route.length, route.connected, route.total)}{#if net.rate !== undefined && res}
        · {t.site.rateText(net.rate, res.kind)}{/if}
    </p>
  {:else}
    <p class="stats meta">{t.site.netOff}</p>
  {/if}

  <ul class="rows">
    {#if res}
      <li class="row">
        <span>{t.site.linkColor}</span>
        <span class="swatch" style:background={res.color}>
          <input
            type="color"
            value={res.color}
            aria-label={t.site.linkColor}
            data-testid="site-net-color"
            onchange={(e) => updateSite((s) => withResourceColor(s, net.resource, e.currentTarget.value))}
          />
        </span>
      </li>
      <ToggleRow
        on={$isolate === net.resource}
        label={t.site.netIsolate}
        title={t.site.netIsolateHint}
        testid="site-net-isolate"
        ontoggle={() => isolate.update((key) => (key === net.resource ? null : net.resource))}
      />
    {/if}
  </ul>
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
  .stats {
    margin: 8px 0 0;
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
</style>
