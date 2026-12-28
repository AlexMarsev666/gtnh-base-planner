<script lang="ts">
  import { t } from '../i18n/en';
  import { groupIndexOfUnit, portIndexOfUnit } from '../model/site/ids';
  import { portIdForUnit, portUnitFor } from './siteSelection';
  import {
    flowAnimation,
    isolate,
    site,
    siteGroup,
    siteHatch,
    siteLink,
    siteLinkDraft,
    siteNet,
    sitePort,
  } from '../state/site';
  import { selectedHatch, selectedUnits, viewMode, xray } from '../state/store';
  import type { Vec3 } from '../model/core/types';
  import { notify } from './notices';
  import { hatchKeyAt, hatchPickHolds, hatchTierRows } from './hatchTierRows';
  import Scene from './Scene.svelte';
  import { groupHatchAt, groupPickHolds } from './siteInspect';
  import { siteBuildInView, siteSceneInView } from './sitePipeline';
  import type { Inset } from './drawerInset';
  import { build } from './pipeline';
  import { frameRequest, moveSelectedBy, viewTheta } from './siteEditing';

  interface Props {
    siteMode: boolean;
    inset: Inset;
    sitePanelOpen: boolean;
    settingsOpen: boolean;
    onpanel: () => void;
    onsettings: () => void;
    onfail: () => void;
  }
  let { siteMode, inset, sitePanelOpen, settingsOpen, onpanel, onsettings, onfail }: Props = $props();

  /** Unit ids of the selected site group or port (highlighted like selected units). */
  const siteSelected = $derived.by(() => {
    // Only the site view needs the site built.
    if (!siteMode) return [];
    const pu = $sitePort ? portUnitFor($siteBuildInView, $sitePort) : null;
    if (pu !== null) return [pu];
    const g = $siteBuildInView.build?.groups.find((x) => x.group.id === $siteGroup);
    return g ? g.units.map((u) => u.id) : [];
  });

  /** Cells of the picked hatch, highlighted in the scene. */
  const markedCells = $derived.by((): Vec3[] => {
    if (!siteMode) {
      const h = $selectedHatch;
      return h && hatchPickHolds($build.scene?.hatches ?? [], h) ? [h.cell] : [];
    }
    const h = $siteHatch;
    return h && groupPickHolds($siteBuildInView.build?.groups ?? [], h) ? [h.cell] : [];
  });
  // A rebuild that no longer has the hatch (another layout, count or machine) drops the pick.
  $effect(() => {
    const h = $selectedHatch;
    if (h && $build.scene && !hatchPickHolds($build.scene.hatches, h)) selectedHatch.set(null);
  });
  $effect(() => {
    const h = $siteHatch;
    const groups = $siteBuildInView.build?.groups;
    if (h && groups && !groupPickHolds(groups, h)) siteHatch.set(null);
  });

  // A removed link (or an undo that takes it away) cannot stay selected.
  // One that stays follows its resource (an undo can change it).
  const linkResource = $derived($site.links.find((l) => l.id === $siteLink)?.resource ?? null);
  $effect(() => {
    if ($siteLink && linkResource === null) siteLink.set(null);
    else if (linkResource !== null) isolate.set(linkResource);
  });

  function onpick(ids: number[]) {
    if (!siteMode) {
      selectedUnits.set(ids);
      return;
    }
    const portId = ids.length ? portIdForUnit($siteBuildInView, ids[0]) : null;
    const g =
      ids.length && portIndexOfUnit(ids[0]) < 0
        ? $siteBuildInView.build?.groups[groupIndexOfUnit(ids[0])]
        : undefined;
    // Selecting one clears the other (see `sitePort`); nothing picked clears both.
    if (portId !== null) sitePort.set(portId);
    else if (g) siteGroup.set(g.group.id);
    else {
      siteGroup.set(null);
      sitePort.set(null);
      siteLink.set(null);
      siteLinkDraft.set(false);
    }
  }

  /** Called after `onpick` with the cell of the hatch block that was clicked, null for anything else. */
  function onpickhatch(cell: Vec3 | null) {
    if (siteMode) {
      const hit = cell ? groupHatchAt($siteBuildInView.build?.groups ?? [], cell) : null;
      siteHatch.set(hit && cell ? { ...hit, cell } : null);
      // A click does not open the panel; it shows the hatch when it is open already.
      if (hit && !sitePanelOpen)
        notify(t.hatchSelected(''), 6000, 'hatch', {
          label: t.site.hatchDetails,
          run: onpanel,
        });
      return;
    }
    const hatches = $build.scene?.hatches ?? [];
    const key = cell ? hatchKeyAt(hatches, cell) : null;
    selectedHatch.set(key && cell ? { key, cell } : null);
    // Settings lists the hatches that have a tier; the others are only highlighted. A click never opens it.
    const hatch = cell ? hatches.find((h) => h.cell.join() === cell.join()) : undefined;
    if (key && hatch && !settingsOpen && hatchTierRows(hatches).some((r) => r.key === key))
      notify(t.hatchSelected(t.hatchKinds[hatch.kind]), 6000, 'hatch', {
        label: t.hatchSetTier,
        run: onsettings,
      });
  }

  function onpicknet(id: number | null) {
    if (!siteMode) return;
    // A picked net replaces a selected link (and its isolation, set below).
    siteLinkDraft.set(false);
    siteLink.set(null);
    siteNet.set(id);
    const n = id === null ? undefined : $siteBuildInView.build?.nets.find((x) => x.id === id);
    isolate.set(n?.resource ?? null);
  }
</script>

<Scene
  scene={siteMode ? $siteSceneInView : $build.scene}
  mode={$viewMode}
  xray={$xray}
  selected={siteMode ? siteSelected : $selectedUnits}
  flow={$flowAnimation}
  onview={(theta) => viewTheta.set(theta)}
  onmove={siteMode ? (dx, dz) => moveSelectedBy(dx, dz, false) : undefined}
  frame={siteMode ? $frameRequest : null}
  {inset}
  {onpick}
  {onpicknet}
  {onpickhatch}
  marked={markedCells}
  {onfail}
  onviewfallback={() => {
    viewMode.set('simple');
    notify(t.texturesUnavailable);
  }}
/>
