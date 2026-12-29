<script lang="ts">
  import { reviewText } from '../i18n/review';
  import { materialName } from './materialName';
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { site } from '../state/site';
  import { connectBelow } from '../state/store';
  import { effectiveRouting } from '../share/siteCodec';
  import { applyFix, type FixTarget, type FixResult, type Scope } from '../model/site/smartFix';
  import { findFixes } from './fixController';
  import { fixes as l } from '../i18n/fixes';
  import { t } from '../i18n/en';
  import { groupName, resName } from './siteNames';
  import ReviewDialog from './ReviewDialog.svelte';
  let { target, close }: { target: FixTarget; close: () => void } = $props();
  const original = get(site),
    routing = effectiveRouting(original, get(connectBelow));
  const current = () =>
    get(site) === original &&
    JSON.stringify(effectiveRouting(original, get(connectBelow))) === JSON.stringify(routing);
  let result = $state.raw<FixResult>(),
    error = $state(''),
    scope = $state<Scope>('local'),
    checked = $state(0);
  onMount(() => {
    const ac = new AbortController();
    const check = () => {
      if (!current()) {
        ac.abort();
        close();
      }
    };
    const stop = site.subscribe(check),
      other = connectBelow.subscribe(check);
    findFixes(original, routing, target, ac.signal, (n, s) => {
      checked = n;
      scope = s;
    }).then(
      (r) => (result = r),
      (e) => {
        if (!ac.signal.aborted) error = String(e);
      },
    );
    return () => {
      stop();
      other();
      ac.abort();
    };
  });
</script>

<ReviewDialog title={l.name + ' · ' + groupName(original, target.group)} {close}>
  {#if target.problem}<p>
      {t.site.warning(
        target.problem,
        (id) => groupName(original, id),
        (r) => resName(original, r),
      )}
    </p>{/if}
  {#if error}<p>{error}</p>
  {:else if !result}<p role="status">{l.checking} · {l.scope[scope]} · {checked}</p>
    <progress></progress>
  {:else}
    <p>{l.checked}: {result.tried} {result.truncated ? l.limit : ''}</p>
    {#if !result.options.length}<p>{l.none}</p>
    {:else}
      <strong>{result.options[0].partial ? l.partial : l.complete}</strong>
      {#each result.options as f, i}
        <details open={i === 0}>
          <summary
            >{l.level[f.level]} · {l.scope[f.scope]} · {f.before} → {f.after} · {l.remainingIssues(
              f.diagnosis.problems.length + f.diagnosis.formation.reduce((n, g) => n + g.n, 0),
            )}</summary
          >
          {#each f.groups as g}
            {@const prev = original.groups.find((x) => x.id === g.id)!}
            {@const relative = {
              ...g,
              origin: [g.origin[0] - f.shift[0], g.origin[1] - f.shift[1]] as [number, number],
            }}
            {@const lines = l.changes(original, prev, relative)}
            {#if lines.length}
              <b>{groupName(original, g.id)}</b>
              {#each lines as line}<div>{line}</div>{/each}
            {/if}
          {/each}
          {#if f.scope === 'expand'}<div>
              {l.site}: {original.size.join(' × ')} → {f.size.join(' × ')} · {l.shift}: {f.shift.join(', ')}
              {#if f.shift.some(Boolean)}· {t.site.groupsCount(original.groups.length)}{/if}
            </div>{/if}
          {#if f.movedPorts.length}<div>{l.ports}: {f.movedPorts.join(', ')}</div>{/if}
          <p>
            {reviewText.connections} · {result.initial.connected}/{result.initial.total} → {f.diagnosis
              .connected}/{f.diagnosis.total}<br />{l.network} · {result.length} → {f.length}
          </p>
          <b>{f.changes.length ? l.materials : l.unchanged}</b>
          {#each f.changes as c}<div>{c.delta > 0 ? '+' : ''}{c.delta} {materialName(c.name)}</div>{/each}
          {#if f.equipment}<p class="warn">{l.performance}</p>{/if}
          {#if f.diagnosis.problems.length || f.diagnosis.formation.length}
            <p class="warn">{l.other}</p>
            <ul>
              {#each f.diagnosis.problems as w}<li>
                  {t.site.warning(
                    w,
                    (id) => groupName(original, id),
                    (r) => resName(original, r),
                  )}
                </li>{/each}
              {#each f.diagnosis.formation as g}<li>
                  {t.validity.groupProblem(groupName(original, g.id), g.n)}
                </li>{/each}
            </ul>
          {/if}
          <div class="actions">
            <button
              class="btn primary"
              data-testid="apply-fix"
              onclick={() => {
                if (current()) site.set(applyFix(original, f));
                close();
              }}>{l.choose}</button
            >
          </div>
        </details>
      {/each}
    {/if}
  {/if}
  <div class="actions"><button class="link" onclick={close}>{result ? l.close : l.cancel}</button></div>
</ReviewDialog>

<style>
  details {
    border-top: 1px solid var(--border);
    padding: 10px 0;
  }
  summary {
    font-weight: 600;
  }
  b {
    display: block;
    margin: 10px 0 3px;
  }
  .warn {
    color: #904207;
  }
  progress {
    width: 100%;
    accent-color: var(--text);
  }
</style>
