<script lang="ts">
  import { catalog, multiblockLabel } from '../data/catalog';
  import { t } from '../i18n/en';
  import ResourceIcon from './ResourceIcon.svelte';
  import { fallbackColor, type ImportRow } from '../import/gtnhplanner';

  let { rows, choices = $bindable() }: { rows: ImportRow[]; choices: Record<string, string> } = $props();

  /**
   * Rows whose machine list has been opened. The others list only their current choice: a chain of 150
   * nodes would otherwise put 30 000 options in the page.
   */
  let expanded = $state<Record<string, boolean>>({});
  /** Catalog entries a row's select lists. */
  const listed = (id: string) =>
    expanded[id] ? catalog : catalog.filter((d) => choices[id] === `mb:${d.id}`);

  /** Show up to three distinct item and fluid outputs per recipe. */
  function shownOutputs(r: ImportRow) {
    const seen = new Set<string>();
    return (r.recipe?.outputs ?? [])
      .filter((o) => {
        const k = o.kind + o.id;
        if ((o.kind !== 'item' && o.kind !== 'fluid') || seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 3);
  }
</script>

<table class="rows" data-testid="import-rows">
  <thead>
    <tr
      ><th>{t.importer.node}</th><th>{t.importer.machine}</th><th>{t.importer.count}</th><th
        >{t.importer.placeAs}</th
      ></tr
    >
  </thead>
  <tbody>
    {#each rows as r (r.node.id)}
      <tr>
        <td class="name">
          <span class="recipe">
            {#each shownOutputs(r) as o (o.kind + o.id)}
              <ResourceIcon
                res={{
                  kind: o.kind as 'item' | 'fluid',
                  name: o.displayName ?? o.id,
                  color: o.dominantColor ?? fallbackColor(`${o.kind}:${o.id}`),
                  icon: o.iconPath,
                }}
                size={22}
              />
            {/each}
            <span>{r.recipe?.name ?? r.node.recipeId}</span>
          </span>
        </td>
        <td>{r.machine}</td>
        <td class="num"
          >{r.count}<span class="meta"> ({Math.round(r.node.machineCount * 100) / 100})</span></td
        >
        <td>
          <select
            class="field select"
            bind:value={choices[r.node.id]}
            aria-label={t.importer.placeAs}
            onpointerdown={() => (expanded[r.node.id] = true)}
            onfocus={() => (expanded[r.node.id] = true)}
          >
            <option value="single">{t.importer.single}</option>
            <option value="placeholder">{t.importer.placeholder}</option>
            <option value="port">{t.importer.port}</option>
            <option value="skip">{t.importer.skip}</option>
            <optgroup label={t.site.groups}>
              {#each listed(r.node.id) as d (d.id)}<option value={`mb:${d.id}`}>{multiblockLabel(d)}</option
                >{/each}
            </optgroup>
          </select>
        </td>
      </tr>
    {/each}
  </tbody>
</table>

<style>
  .meta {
    color: var(--muted);
    text-transform: none;
    letter-spacing: 0.02em;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 8px;
  }
  th {
    font-weight: normal;
    text-align: left;
    padding: 4px 8px 4px 0;
    border-bottom: 1px solid var(--line);
  }
  td {
    padding: 3px 8px 3px 0;
    color: var(--text);
    text-transform: none;
    letter-spacing: 0.02em;
    vertical-align: middle;
  }
  .recipe {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .num {
    white-space: nowrap;
  }
  .select {
    text-align: left;
    text-transform: none;
    letter-spacing: 0.02em;
    max-width: 240px;
    cursor: pointer;
  }
  @media (max-width: 640px) {
    th:nth-child(2),
    td:nth-child(2) {
      display: none;
    }
  }
</style>
