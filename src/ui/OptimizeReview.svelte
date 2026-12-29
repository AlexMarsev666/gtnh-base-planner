<script lang="ts">
  import { materialName } from './materialName';
  import { pendingOptimization, dismissReview } from './siteCommands';
  import ReviewDialog from './ReviewDialog.svelte';
  import { reviewText as l } from '../i18n/review';
  import { t } from '../i18n/en';
  import { groupName, resName } from './siteNames';
</script>

{#if $pendingOptimization}
  {@const { candidate, details: o, apply } = $pendingOptimization}
  <ReviewDialog title={l.title} close={dismissReview}>
    <p>
      {t.site.optimized(o.start.blocks, o.result.blocks, o.reshaped)}{l.delta(o.start, o.result)}{o.truncated
        ? t.site.optimizeTruncated
        : ''}
    </p>
    <b>{l.reason(o.start, o.result)}</b>
    {#if o.initial && o.diagnosis}<p>
        {l.connections} · {o.initial.connected}/{o.initial.total} → {o.diagnosis.connected}/{o.diagnosis
          .total}
      </p>{/if}
    {#if o.moved?.length}<details>
        <summary>{l.moved} · {o.moved.length}</summary>{o.moved
          .map((id) => groupName(candidate, id))
          .join(', ')}
      </details>{/if}
    {#if o.changes?.length}<details open>
        <summary>{l.materials}</summary>{#each o.changes as c}<div>
            {c.delta > 0 ? '+' : ''}{c.delta}
            {materialName(c.name)}
          </div>{/each}
      </details>{/if}
    <strong>{l.unresolved}</strong>
    {#if o.diagnosis}
      <ul>
        {#each o.diagnosis.problems as w}<li>
            {t.site.warning(
              w,
              (id) => groupName(candidate, id),
              (r) => resName(candidate, r),
            )}
          </li>{/each}
        {#each o.diagnosis.formation as g}<li>
            {t.validity.groupProblem(groupName(candidate, g.id), g.n)}
          </li>{/each}
      </ul>
    {/if}
    <div class="actions">
      <button class="link" onclick={dismissReview}>{l.keep}</button><button
        class="btn primary"
        onclick={apply}>{l.apply}</button
      >
    </div>
  </ReviewDialog>
{/if}
