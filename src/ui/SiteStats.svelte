<script lang="ts">
  import { groupLabel } from '../data/generic';
  import { t } from '../i18n/en';
  import { site, siteGroup, siteNet } from '../state/site';
  import { diagnose } from '../model/site/diagnostics';
  import { reviewText } from '../i18n/review';
  import { sitePipes, siteCables } from '../state/site';
  import { siteBuild, siteBusy } from './sitePipeline';

  interface Props {
    onproblems: () => void;
  }
  let { onproblems }: Props = $props();

  const build = $derived($siteBuild.build);

  const main = $derived.by(() => {
    if (!build) return $siteBusy ? [t.site.building] : [];
    const s = build.stats;
    const out = [t.site.groupCount(s.groups), t.units(s.units), t.blocks(s.blocks)];
    if (s.sharedBlocks) out.push(t.site.sharedWalls(s.sharedBlocks));
    if ($siteBusy) out.unshift(t.site.building);
    // While editing, the pipes wait (and their counts would read 0).
    if ($siteBuild.pending) {
      out.push(t.site.pipesWait);
      return out;
    }
    if (s.pipeBlocks) out.push(t.pipeLength(s.pipeBlocks));
    if (s.cableBlocks) {
      const byType = new Map<string, number>();
      for (const n of build.nets)
        if (n.kind === 'power' && n.route?.length)
          byType.set(
            $site.resources[n.resource]?.name ?? n.resource,
            (byType.get($site.resources[n.resource]?.name ?? n.resource) ?? 0) + n.route.length,
          );
      if (byType.size) for (const [name, blocks] of byType) out.push(t.site.cableType(name, blocks));
      else out.push(t.cableLength(s.cableBlocks));
    }
    if (s.terminals) out.push(t.site.connected(s.connected, s.terminals));
    if (diagnosis?.missing) out.push(reviewText.missing(diagnosis.missing));
    if ((!$sitePipes || !$siteCables) && build.nets.some((n) => !n.route)) out.push(reviewText.unchecked);
    return out;
  });

  const detail = $derived.by(() => {
    if (!build) return null;
    if ($siteNet !== null) {
      const n = build.nets.find((x) => x.id === $siteNet);
      const res = n ? $site.resources[n.resource] : undefined;
      if (n && res && n.route) {
        const base = t.site.netInfo(res.name, n.route.length, n.route.connected, n.route.total);
        return n.rate !== undefined ? `${base} · ${t.site.rateText(n.rate, res.kind)}` : base;
      }
    }
    const g = build.groups.find((x) => x.group.id === $siteGroup);
    if (g) {
      const name = groupLabel(g.group, g.def);
      const src = g.group.source
        ? [g.group.source.name, g.group.source.tier].filter(Boolean).join(' · ')
        : undefined;
      return t.site.groupInfo(name, g.units.length, src);
    }
    return null;
  });

  const diagnosis = $derived(build ? diagnose(build) : null);
  const problems = $derived(diagnosis ? diagnosis.problems.length + diagnosis.formation.length : 0);
</script>

{#if main.length || detail}
  <footer class="stats" data-testid="site-stats">
    <div class="box">
      {#each main as part, i (i)}
        {#if i > 0}<span class="dot" aria-hidden="true">{t.separator}</span>{/if}
        <span>{part}</span>
      {/each}
      {#if problems}
        <span class="dot" aria-hidden="true">{t.separator}</span>
        <button class="link warn" data-testid="site-problems" onclick={onproblems}
          >{t.site.problemCount(problems)}</button
        >
      {/if}
      {#if detail}
        <span class="break" aria-hidden="true"></span>
        <span class="detail" data-testid="site-detail">{detail}</span>
      {/if}
    </div>
  </footer>
{/if}

<style>
  .stats {
    left: calc(160px + var(--outline-w, 0px));
    right: 280px;
  }
  .box {
    align-items: baseline;
  }
  .warn {
    pointer-events: auto;
    color: var(--text);
    padding: 0;
    font-size: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
  }
  .break {
    flex-basis: 100%;
    height: 0;
  }
  .detail {
    color: var(--text);
  }
  @media (max-width: 640px) {
    .stats {
      left: var(--gutter);
      right: var(--gutter);
    }
  }
</style>
