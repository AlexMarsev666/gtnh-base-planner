<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../i18n/en';
  import {
    appMode,
    isolate,
    site,
    siteGroup,
    siteHatch,
    siteLink,
    siteLinkDraft,
    siteNet,
    sitePort,
  } from '../state/site';
  import { plan, selectedHatch } from '../state/store';
  import { selectMultiblock } from './actions';
  import { startSessions } from './appSession';
  import BlocksPanel from './BlocksPanel.svelte';
  import { clearOtherViewWarnings, createBuildWarnings } from './buildWarnings';
  import { watchDrawerInset, type Inset } from './drawerInset';
  import Footer from './Footer.svelte';
  import ImportDialog from './ImportDialog.svelte';
  import Legend from './Legend.svelte';
  import { narrow } from './narrow';
  import Notices from './Notices.svelte';
  import Picker from './Picker.svelte';
  import { build, machineBusy, machineDef } from './pipeline';
  import PlannerScene from './PlannerScene.svelte';
  import SceneToolbar from './SceneToolbar.svelte';
  import { handleSiteShortcut } from './siteShortcuts';
  import MoveHint from './MoveHint.svelte';
  import Settings from './Settings.svelte';
  import { updateSite, withGroupPatched } from './siteActions';
  import { shiftHeld } from './siteEditing';
  import OptimizeReview from './OptimizeReview.svelte';
  import SiteBar from './SiteBar.svelte';
  import SiteOutline from './SiteOutline.svelte';
  import { addGroup } from './siteCommands';
  import SiteEmpty from './SiteEmpty.svelte';
  import SiteLegend from './SiteLegend.svelte';
  import SitePanel from './SitePanel.svelte';
  import { siteBuildInView, siteSceneInView } from './sitePipeline';
  import { siteBomTiers } from '../model/site/siteScene';
  import SiteStats from './SiteStats.svelte';
  import StatsLine from './StatsLine.svelte';
  import TopBar from './TopBar.svelte';

  let machinePanel = $state<'picker' | 'settings' | null>(null);
  const pickerOpen = $derived(machinePanel === 'picker');
  const settingsOpen = $derived(machinePanel === 'settings');
  let rendererFailed = $state(false);
  let sitePanelOpen = $state(false);
  /** The required-blocks drawer (both views); it shares the right edge with Settings and the Template panel. */
  let blocksOpen = $state(false);
  let importOpen = $state(false);
  /** Site view: what the multiblock picker is open for. */
  let sitePicker = $state<'add' | 'change' | null>(null);

  const def = $derived($machineDef);
  const siteMode = $derived($appMode === 'site');
  /** The empty Template shows its start card (it is not covered by the picker or the import dialog). */
  const emptyShown = $derived(siteMode && !$site.groups.length && !importOpen && !sitePicker);
  /** The template's bill of materials comes from one build: its scene and the keys of its hatches match. */
  const siteBom = $derived(siteMode ? $siteBuildInView.build : null);

  onMount(startSessions);

  const warnBuild = createBuildWarnings();
  $effect(() => {
    const result = $build;
    if (!siteMode) warnBuild(result);
  });
  $effect(() => clearOtherViewWarnings(siteMode));

  function openSitePanel() {
    sitePanelOpen = true;
    blocksOpen = false;
  }

  function openSitePicker(purpose: 'add' | 'change') {
    sitePicker = purpose;
    sitePanelOpen = false;
  }

  function toggleBlocks() {
    blocksOpen = !blocksOpen;
    if (blocksOpen) {
      // Blocks follows mode switches. Leave neither view with a second drawer behind it.
      machinePanel = null;
      sitePanelOpen = false;
    }
  }

  function openSettings() {
    machinePanel = 'settings';
    blocksOpen = false;
  }

  function togglePicker() {
    machinePanel = pickerOpen ? null : 'picker';
    blocksOpen = false;
  }

  function onselect(id: string) {
    selectMultiblock(id);
    machinePanel = null;
  }

  function onsitepick(id: string) {
    const purpose = sitePicker;
    sitePicker = null;
    if (purpose === 'add') addGroup(id);
    else if (purpose === 'change' && $siteGroup) {
      const gid = $siteGroup;
      updateSite((s) => withGroupPatched(s, gid, { multiblockId: id }));
    }
    openSitePanel();
  }

  function onkeydown(e: KeyboardEvent) {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Shift') shiftHeld.set(true);
    if (e.key === 'Escape') {
      if (siteMode) {
        if (importOpen) importOpen = false;
        else if (sitePicker) sitePicker = null;
        else if ($siteHatch) siteHatch.set(null);
        else if ($siteLinkDraft) siteLinkDraft.set(false);
        else if ($siteLink) siteLink.set(null);
        else if (sitePanelOpen) sitePanelOpen = false;
        else if (blocksOpen) blocksOpen = false;
        else {
          siteGroup.set(null);
          sitePort.set(null);
          siteNet.set(null);
          isolate.set(null);
        }
      } else if (pickerOpen) machinePanel = null;
      else if ($selectedHatch) selectedHatch.set(null);
      else if (settingsOpen) machinePanel = null;
      else if (blocksOpen) blocksOpen = false;
      return;
    }
    if (siteMode && !importOpen && !sitePicker) handleSiteShortcut(e);
  }

  function onkeyup(e: KeyboardEvent) {
    if (e.key === 'Shift') shiftHeld.set(false);
  }

  /** The docked outline: the Template view's groups and links, except on narrow screens. */
  const outlineDocked = $derived(siteMode && !sitePicker && !$narrow);

  /** Canvas pixels the outline and the open drawer cover: the view centres the model in the rest. */
  let inset = $state<Inset>({ left: 0, right: 0, bottom: 0, top: 0 });
  $effect(() => {
    // Re-measure whenever the outline appears or a drawer opens or closes.
    void sitePanelOpen;
    void settingsOpen;
    void blocksOpen;
    void siteMode;
    void outlineDocked;
    return watchDrawerInset((next) => (inset = next));
  });
</script>

<svelte:window {onkeydown} {onkeyup} onblur={() => shiftHeld.set(false)} />

<main style:--outline-w={outlineDocked ? '260px' : '0px'} style:--drawer-w="{inset.right}px">
  <PlannerScene
    {siteMode}
    {inset}
    {sitePanelOpen}
    {settingsOpen}
    onpanel={openSitePanel}
    onsettings={openSettings}
    onfail={() => (rendererFailed = true)}
  />

  {#if siteMode}
    {#if rendererFailed || (!$siteSceneInView && !emptyShown)}
      <div class="placeholder" class:aside={emptyShown} data-testid="preview-notice">
        <!-- Before the first build arrives from the worker there is simply nothing to show yet. -->
        <span
          >{$siteSceneInView
            ? t.viewUnavailable
            : $siteBuildInView.error || $siteBuildInView.build
              ? t.previewUnavailable
              : t.site.building}</span
        >
        {#if $siteBuildInView.error}<span class="detail">{$siteBuildInView.error}</span>{/if}
      </div>
    {/if}

    <OptimizeReview />
    <SiteBar
      panelOpen={sitePanelOpen}
      {blocksOpen}
      ontogglepanel={() => {
        if (sitePanelOpen) sitePanelOpen = false;
        else openSitePanel();
      }}
      ontoggleblocks={toggleBlocks}
      onimport={() => (importOpen = true)}
    />

    {#if sitePicker}
      <Picker
        currentId={$site.groups.find((g) => g.id === $siteGroup)?.multiblockId ?? ''}
        onselect={onsitepick}
        onclose={() => (sitePicker = null)}
      />
    {:else}
      {#if outlineDocked}
        <SiteOutline onpick={openSitePicker} onselect={openSitePanel} />
      {/if}
      <SiteLegend />
      {#if !importOpen}<SceneToolbar view="site" />{/if}
      {#if emptyShown}
        <SiteEmpty onadd={() => openSitePicker('add')} onimport={() => (importOpen = true)} />
      {/if}
      <SiteStats onproblems={openSitePanel} />
      {#if ($siteGroup || $sitePort) && !importOpen}<MoveHint port={!!$sitePort} />{/if}
      {#if blocksOpen}
        <BlocksPanel
          scene={siteBom?.scene ?? null}
          siteTiers={siteBom ? siteBomTiers(siteBom.groups) : undefined}
          onclose={() => (blocksOpen = false)}
        />
      {/if}
      {#if sitePanelOpen}
        <SitePanel
          onclose={() => (sitePanelOpen = false)}
          onimport={() => (importOpen = true)}
          onpick={openSitePicker}
        />
      {/if}
    {/if}

    {#if importOpen}
      <ImportDialog onclose={() => (importOpen = false)} />
    {/if}
  {:else}
    {#if !$build.scene || rendererFailed}
      <div class="placeholder" data-testid="preview-notice">
        <!-- Before the first build arrives from the worker there is simply nothing to show yet. -->
        <span
          >{$build.scene
            ? t.viewUnavailable
            : !$build.error && ($machineBusy || !$build.pack)
              ? t.site.building
              : t.previewUnavailable}</span
        >
        {#if $build.error}<span class="detail">{$build.error}</span>{/if}
      </div>
    {/if}

    <TopBar
      {def}
      {pickerOpen}
      {settingsOpen}
      {blocksOpen}
      ontogglepicker={togglePicker}
      ontogglesettings={() => {
        if (settingsOpen) machinePanel = null;
        else openSettings();
      }}
      ontoggleblocks={toggleBlocks}
    />

    {#if pickerOpen}
      <Picker currentId={$plan.multiblockId} {onselect} onclose={() => (machinePanel = null)} />
    {:else}
      <SceneToolbar view="machine" />
      <Legend enabled={$plan.enabledHatches} colors={$plan.colors} />
      <StatsLine result={$build} />
    {/if}

    {#if blocksOpen && !pickerOpen}
      <BlocksPanel scene={$build.scene} tiers={$plan} onclose={() => (blocksOpen = false)} />
    {/if}

    {#if settingsOpen}
      <Settings {def} onclose={() => (machinePanel = null)} />
    {/if}
  {/if}

  <Footer />
  <Notices />
</main>

<style>
  main {
    position: fixed;
    inset: 0;
    overflow: hidden;
  }
  .placeholder {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    pointer-events: none;
    padding: 0 var(--gutter);
    text-align: center;
  }
  /* Beside the start card: at the top of the free area instead of its centre. */
  .placeholder.aside {
    inset: calc(var(--bar-h) + 52px) 0 auto;
    padding-left: calc(var(--gutter) + var(--outline-w, 0px));
    padding-right: calc(var(--gutter) + var(--drawer-w, 0px));
  }
  .detail {
    color: var(--muted);
    text-transform: none;
    letter-spacing: 0.02em;
  }
</style>
