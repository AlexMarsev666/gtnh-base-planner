<script lang="ts">
  import { siteProject } from '../state/projects';
  import { materials as materialText } from '../i18n/materials';

  import type { FixTarget } from '../model/site/smartFix';
  import type { SiteWarning } from '../model/site/buildTypes';
  import { fixes } from '../i18n/fixes';
  import { reviewText } from '../i18n/review';
  let fix = $state.raw<FixTarget>();
  function affected(w: SiteWarning) {
    if ('group' in w) return w.group;
    if (w.type === 'overlap') return w.groups[0];
    if (w.type === 'unrouted')
      return build?.nets.find((n) => n.resource === w.resource)?.terminals.find((t) => t.group)?.group;
  }
  import { t } from '../i18n/en';
  import { MAX_CORRIDOR, SITE_MAX_SIZE, SITE_MIN_SIZE } from '../share/siteCodec';
  import {
    site,
    siteGroup,
    siteLink,
    siteLinkDraft,
    siteNet,
    sitePort,
    templateTab,
    type TemplateTab,
  } from '../state/site';
  import GroupInspector from './GroupInspector.svelte';
  import LinkForm from './LinkForm.svelte';
  import LinkInspector from './LinkInspector.svelte';
  import NetInspector from './NetInspector.svelte';
  import PortInspector from './PortInspector.svelte';
  import { narrow } from './narrow';
  import NumberStepper from './NumberStepper.svelte';
  import { updateSite, withCorridor, withName, withSiteSize } from './siteActions';
  import { splitWarnings } from './siteInspect';
  import { siteBuild } from './sitePipeline';
  import SiteRoutingSettings from './SiteRoutingSettings.svelte';
  import { groupName as siteGroupName, resName as siteResName } from './siteNames';
  import SiteOutline from './SiteOutline.svelte';
  import Tabs from './Tabs.svelte';
  import { groupErrorCount } from './validityText';

  interface Props {
    onclose: () => void;
    onimport: () => void;
    /** Open the multiblock picker to add a group (`add`) or change the selected one (`change`). */
    onpick: (purpose: 'add' | 'change') => void;
  }
  let { onclose, onimport, onpick }: Props = $props();

  const build = $derived($siteBuild.build);
  const selected = $derived($site.groups.find((g) => g.id === $siteGroup) ?? null);
  const placed = $derived(build?.groups.find((g) => g.group.id === $siteGroup));
  const selectedPort = $derived($site.ports.find((p) => p.id === $sitePort) ?? null);
  const selectedLink = $derived($site.links.find((l) => l.id === $siteLink) ?? null);
  const selectedNet = $derived(build?.nets.find((n) => n.id === $siteNet) ?? null);

  const groupName = (id: string) => siteGroupName($site, id);
  const resName = (key: string) => siteResName($site, key);

  const warnings = $derived(splitWarnings(build?.warnings ?? []));
  const notes = $derived(build?.notes ?? []);
  /** Groups GT would not form, with their number of problems. */
  const wontForm = $derived(
    (build?.groups ?? []).map((g) => ({ id: g.group.id, n: groupErrorCount(g) })).filter((g) => g.n > 0),
  );

  const templateTabs = [
    { id: 'layout', label: t.site.tabs.layout },
    { id: 'routing', label: t.site.tabs.routing },
  ];
  function setTemplateTab(id: string) {
    const tab: TemplateTab | undefined = (['layout', 'routing'] as const).find((x) => x === id);
    if (tab) templateTab.set(tab);
  }

  // The inspector is at the top: bring it into view when the selection changes (from the scene too).
  let drawer = $state<HTMLElement>();
  $effect(() => {
    void [$siteGroup, $sitePort, $siteLink, $siteLinkDraft, $siteNet];
    drawer?.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Numeric fields
  function commitSize(axis: 0 | 1, text: string) {
    const n = Number(text.trim());
    if (text.trim() === '' || !Number.isFinite(n)) return;
    const size: [number, number] = [...$site.size];
    size[axis] = n;
    updateSite((s) => withSiteSize(s, size[0], size[1]));
  }
  function commitCorridor(text: string) {
    const n = Number(text.trim());
    if (text.trim() !== '' && Number.isFinite(n)) updateSite((s) => withCorridor(s, n));
  }
</script>

<aside class="drawer" aria-label={t.site.panel} data-testid="site-panel" bind:this={drawer}>
  <div class="top">
    <span class="title">{t.site.panel}</span>
    <button class="link" onclick={onclose}>{t.close}</button>
  </div>

  {#if selected}
    <GroupInspector group={selected} {placed} onreplace={() => onpick('change')} />
  {:else if selectedPort}
    <PortInspector port={selectedPort} />
  {:else if selectedLink}
    <LinkInspector link={selectedLink} />
  {:else if $siteLinkDraft}
    <LinkForm />
  {:else if selectedNet}
    <NetInspector net={selectedNet} />
  {:else}
    {#if $siteProject.report}
      {@const report = $siteProject.report}
      <details data-testid="import-report">
        <summary>{materialText.report} · {report.groups}</summary>
        <p>{t.importer.done(report.groups, report.ports, report.links)}</p>
        {#if report.truncated}<p>{materialText.truncated}</p>{/if}
        {#each report.events ?? [] as e}
          {@const available = e.group
            ? $site.groups.some((g) => g.id === e.group && g.source)
            : e.port
              ? $site.ports.some((p) => p.id === e.port && p.resource === e.source)
              : e.link
                ? $site.links.some((l) => l.id === e.link && l.resource === e.source)
                : false}
          <p>
            <b>{materialText.events[e.reason]}</b> · {e.source}
            {e.detail ?? ''}
            {#if available}<button
                class="link"
                onclick={() => {
                  if (e.group) siteGroup.set(e.group);
                  else if (e.port) sitePort.set(e.port);
                  else if (e.link) siteLink.set(e.link);
                }}>{reviewText.inspect}</button
              >
            {:else if e.group || e.port || e.link}{materialText.removed}{/if}
          </p>
        {/each}
      </details>
    {/if}
    {#if warnings.problems.length || wontForm.length}
      <section>
        <h2>{t.site.problems}</h2>
        <ul class="rows problems" data-testid="site-problem-list">
          {#each warnings.problems as w, i (i)}
            {@const id = affected(w)}
            <li>
              {t.site.warning(w, groupName, resName)}
              {#if id}<div class="fix-row">
                  <button class="link" onclick={() => siteGroup.set(id)}>{reviewText.inspect}</button>
                  <button
                    class="link"
                    disabled={$siteBuild.pending || $siteBuild.of !== $site}
                    onclick={() => (fix = { group: id, problem: w })}>{fixes.name}</button
                  >
                </div>{/if}
            </li>
          {/each}
          {#each wontForm as g (g.id)}
            <li data-testid="site-wont-form">
              {t.validity.groupProblem(groupName(g.id), g.n)}
              <button
                class="link"
                disabled={$siteBuild.pending || $siteBuild.of !== $site}
                onclick={() => (fix = { group: g.id })}>{fixes.name}</button
              >
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if notes.length || warnings.info.length}
      <section>
        <h2>{t.site.notes}</h2>
        <ul class="rows problems info" data-testid="site-note-list">
          {#each notes as n, i (i)}
            <li>{t.site.note(n, groupName, resName)}</li>
          {/each}
          {#each warnings.info as w, i (i)}
            <li>{t.site.warning(w, groupName, resName)}</li>
          {/each}
        </ul>
      </section>
    {/if}

    <div class="tabbar">
      <Tabs
        tabs={templateTabs}
        active={$templateTab}
        onchange={setTemplateTab}
        label={t.site.tabs.template}
        testid="site-template-tabs"
      />
    </div>
    <div
      role="tabpanel"
      id="site-template-tabs-panel"
      aria-labelledby="site-template-tabs-tab-{$templateTab}"
    >
      {#if $templateTab === 'layout'}
        <section>
          <h2>{t.site.size}</h2>
          <label class="row">
            <span>{t.site.name}</span>
            <input
              class="field text"
              type="text"
              value={$site.name ?? ''}
              placeholder={t.site.unnamed}
              aria-label={t.site.name}
              onchange={(e) => updateSite((s) => withName(s, e.currentTarget.value))}
            />
          </label>
          <div class="fields">
            <label class="pair"
              ><span>{t.site.width}</span><NumberStepper
                value={String($site.size[0])}
                label={t.site.width}
                min={SITE_MIN_SIZE}
                max={SITE_MAX_SIZE}
                width="2.8em"
                testid="site-width"
                oncommit={(v) => commitSize(0, v)}
              /></label
            >
            <label class="pair"
              ><span>{t.site.depth}</span><NumberStepper
                value={String($site.size[1])}
                label={t.site.depth}
                min={SITE_MIN_SIZE}
                max={SITE_MAX_SIZE}
                width="2.8em"
                testid="site-depth"
                oncommit={(v) => commitSize(1, v)}
              /></label
            >
            <label class="pair"
              ><span>{t.site.corridor}</span><NumberStepper
                value={String($site.corridor)}
                label={t.site.corridor}
                min={0}
                max={MAX_CORRIDOR}
                width="2em"
                oncommit={commitCorridor}
              /></label
            >
          </div>
          <p class="hint">{t.site.sizeHint(SITE_MIN_SIZE, SITE_MAX_SIZE)}</p>
          <ul class="rows">
            <!-- In the top bar on wide screens; here only when the bar has no room for it. -->
            <li class="row narrow-only">
              <button class="btn" onclick={onimport}>{t.site.importOpen}</button>
            </li>
          </ul>
        </section>
      {:else if $templateTab === 'routing'}
        <section data-testid="site-routing">
          <h2>{t.site.routing}</h2>
          <SiteRoutingSettings />
        </section>
      {/if}
    </div>
  {/if}

  {#if $narrow}
    <SiteOutline embedded {onpick} />
  {/if}
</aside>
{#if fix}{#await import('./SmartFix.svelte') then modal}<modal.default
      target={fix}
      close={() => (fix = undefined)}
    />{/await}{/if}

<style>
  .fix-row {
    display: flex;
    gap: 14px;
    margin: 6px 0;
  }
  details {
    margin-top: 16px;
    overflow-wrap: anywhere;
    line-height: 1.55;
  }
  summary {
    cursor: pointer;
    color: var(--text);
  }
  .drawer {
    width: 340px;
  }
  .top {
    position: sticky;
    top: 0;
    background: var(--bg);
    z-index: 1;
  }
  section {
    margin-top: 32px;
  }
  h2 {
    margin: 0 0 12px;
  }
  .tabbar {
    margin-top: 24px;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 32px;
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
  .text {
    flex: 1;
    min-width: 0;
  }
  .hint {
    margin: 8px 0 0;
  }
  .problems li {
    color: var(--text);
    margin-bottom: 4px;
  }
  .info li {
    color: var(--muted);
  }
  @media (min-width: 761px) {
    .narrow-only {
      display: none;
    }
  }
  @media (max-width: 640px) {
    .drawer {
      width: auto;
    }
    section {
      margin-top: 20px;
    }
  }
</style>
