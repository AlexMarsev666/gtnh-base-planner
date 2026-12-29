<script lang="ts">
  import { layers as l } from '../i18n/layers';
  import { t } from '../i18n/en';
  import { siteProject } from '../state/projects';
  import { buildLayer, levels, encodeMarks, decodeMarks } from '../model/site/layers';
  import { diagnose } from '../model/site/diagnostics';
  import { siteBomTiers } from '../model/site/siteScene';
  import type { SiteBuild } from '../model/site/buildTypes';
  import ReviewDialog from './ReviewDialog.svelte';
  let { build, close }: { build: SiteBuild; close: () => void } = $props();
  const ys = $derived(
    [
      ...new Set([
        ...levels(build.scene),
        ...Object.keys($siteProject.installed).map(Number).filter(Number.isSafeInteger),
      ]),
    ].sort((a, b) => a - b),
  );
  const issues = $derived(diagnose(build));
  const tiers = $derived(siteBomTiers(build.groups));
  let index = $state(0),
    scale = $state(18);
  const y = $derived(ys[Math.min(index, ys.length - 1)] ?? 0);
  const layer = $derived(buildLayer(build.scene, y, tiers)),
    cells = $derived(layer.cells);
  const marks = $derived(decodeMarks($siteProject.installed[y], y));
  const changed = $derived([...marks].filter(([k, s]) => cells.get(k)?.stamp !== s));
  let x = $state(0),
    z = $state(0);
  const key = $derived([x, y, z].join()),
    selected = $derived(cells.get(key));
  const bounds = $derived.by(() => {
    let left = 0,
      top = 0,
      [right, end] = build.scene.site?.size ?? [1, 1];
    for (const c of cells.values()) {
      left = Math.min(left, c.pos[0]);
      top = Math.min(top, c.pos[2]);
      right = Math.max(right, c.pos[0] + 1);
      end = Math.max(end, c.pos[2] + 1);
    }
    return { left, top, w: right - left, d: end - top };
  });
  const step = $derived(Math.max(1, Math.min(scale, Math.floor(6144 / Math.max(bounds.w, bounds.d)))));
  let canvas: HTMLCanvasElement;
  const arrows = { north: '↑', south: '↓', east: '→', west: '←', up: '+', down: '−' };
  function save(next: Map<string, string>) {
    const installed = { ...$siteProject.installed };
    if (next.size) installed[y] = encodeMarks(next);
    else delete installed[y];
    siteProject.change({ installed });
  }
  function toggle() {
    const next = new Map(marks);
    if (!selected || next.get(key) === selected.stamp) next.delete(key);
    else if (!selected.conflict) next.set(key, selected.stamp);
    save(next);
  }
  function pick(e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    if (!e.detail) {
      toggle();
      return;
    }
    const col = Math.floor(((e.clientX - r.left) * canvas.width) / r.width / step) - 1;
    const row = Math.floor(((e.clientY - r.top) * canvas.height) / r.height / step) - 1;
    if (col >= 0 && row >= 0) {
      x = bounds.left + col;
      z = bounds.top + row;
    }
  }
  $effect(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const s = step;
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.translate(s, s);
    // Keep tick labels outside the buildable area and emphasize five-block intervals.
    ctx.font = Math.min(s, 11) + 'px monospace';
    ctx.fillStyle = '#9fb4ca';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [extent, origin, across] of [
      [bounds.w, bounds.left, true],
      [bounds.d, bounds.top, false],
    ] as const) {
      for (let i = 0; i < extent; i++) {
        const n = i + origin,
          major = n % 5 === 0,
          offset = i * s;
        ctx.fillStyle = major ? '#34455a' : '#1c2b3c';
        if (across) ctx.fillRect(offset, 0, 1, bounds.d * s);
        else ctx.fillRect(0, offset, bounds.w * s, 1);
        if (major) {
          ctx.fillStyle = '#c2d4e4';
          ctx.fillText(
            String(n),
            across ? offset + s / 2 : -s / 2,
            across ? -s / 2 : offset + s / 2,
            across ? 4 * s : s,
          );
        }
      }
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + Math.floor(s * 0.8) + 'px sans-serif';
    for (const [k, c] of cells) {
      const a = (c.pos[0] - bounds.left) * s,
        b = (c.pos[2] - bounds.top) * s;
      ctx.fillStyle = c.conflict ? '#ed374e' : c.color;
      let text = c.face ? arrows[c.face] : '';
      if (c.steps) {
        ctx.fillRect(a + 0.26 * s, b + 0.26 * s, s * 0.48, s * 0.48);
        ctx.strokeStyle = c.color;
        ctx.lineWidth = Math.max(2, s * 0.32);
        for (const dir of c.steps) {
          const [dx, dy, dz] = dir.split(',').map(Number);
          if (dy) {
            text += dy > 0 ? '+' : '−';
            continue;
          }
          ctx.beginPath();
          ctx.moveTo(a + s / 2, b + s / 2);
          ctx.lineTo(a + ((1 + dx) * s) / 2, b + ((1 + dz) * s) / 2);
          ctx.stroke();
        }
      } else ctx.fillRect(a, b, Math.max(1, s - 1), Math.max(1, s - 1));
      if (text) {
        ctx.fillStyle = '#061322';
        ctx.fillText(text, a + s / 2 + 1, b + s / 2 + 1, s);
        ctx.fillStyle = 'white';
        ctx.fillText(text, a + s / 2, b + s / 2, s);
      }
      if (marks.has(k)) {
        ctx.fillStyle = marks.get(k) === c.stamp ? '#57ff99' : '#ffb746';
        ctx.fillRect(a, b, s * 0.4, s * 0.4);
      }
    }
    for (const [k] of changed)
      if (!cells.has(k)) {
        const [cx, , cz] = k.split(',').map(Number);
        ctx.fillStyle = '#ffb746';
        ctx.fillRect((cx - bounds.left) * s, (cz - bounds.top) * s, s * 0.4, s * 0.4);
      }
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.strokeRect((x - bounds.left) * s, (z - bounds.top) * s, s, s);
  });
</script>

<ReviewDialog title={l.title} {close} wide>
  <div class="tools">
    <button class="btn" aria-label={l.prev} disabled={index <= 0} onclick={() => index--}>−</button>
    <label
      >Y <select bind:value={index} data-testid="build-y"
        >{#each ys as n, i}<option value={i}>{n}</option>{/each}</select
      ></label
    >
    <button class="btn" aria-label={l.next} disabled={index >= ys.length - 1} onclick={() => index++}
      >+</button
    >
    <span>{l.north}</span><label>{l.zoom} <input type="range" min="6" max="32" bind:value={scale} /></label>
  </div>
  {#if issues.problems.length || issues.formation.length}<p class="warn">{l.problems}</p>{/if}
  <div class="plan">
    <div>
      <div class="scroll">
        <button class="map" aria-label={l.title} onclick={pick}
          ><canvas bind:this={canvas} width={(bounds.w + 1) * step} height={(bounds.d + 1) * step}
          ></canvas></button
        >
      </div>
      <div class="tools">
        <label>X <input type="number" bind:value={x} /></label><label
          >Z <input type="number" bind:value={z} /></label
        >
        <strong>{selected?.name ?? l.empty} {selected?.face ?? ''}</strong>
        <button class="link" disabled={(!selected || selected.conflict) && !marks.has(key)} onclick={toggle}
          >{l.toggle}</button
        >
      </div>
      <p class="hint">{l.hint}</p>
    </div>
    <section>
      <strong data-testid="installed">{l.progress(marks.size - changed.length, cells.size)}</strong>
      <div class="tools">
        <button
          class="btn"
          data-testid="install-layer"
          onclick={() =>
            save(new Map([...cells].filter(([, c]) => !c.conflict).map(([k, c]) => [k, c.stamp])))}
          >{l.install}</button
        >
        <button class="link" onclick={() => save(new Map())}>{l.clear}</button>
      </div>
      {#if changed.length}<details class="warn">
          <summary>{l.review(changed.length)}</summary>{#each changed.slice(0, 100) as [k]}<button
              class="link"
              onclick={() => {
                [x, , z] = k.split(',').map(Number);
              }}>{k}</button
            >
          {/each}
        </details>{/if}
      <h3>{l.materials}</h3>
      {#each [...layer.bom.blocks, ...layer.bom.io] as r}<div>
          {r.label ?? ('io' in r ? t.bom.ioClass[r.io] : '')} × {r.count}
        </div>{/each}
    </section>
  </div>
</ReviewDialog>

<style>
  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin: 8px 0;
  }
  .plan {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(210px, 28%);
    gap: 14px;
  }
  .scroll {
    overflow: auto;
    max-height: 49dvh;
    background: #091523;
    border-radius: 6px;
  }
  .map {
    display: block;
    cursor: crosshair;
    background: transparent;
    border: 0;
    padding: 0;
  }
  canvas {
    display: block;
  }
  input[type='number'] {
    width: 5em;
  }
  .warn {
    color: #904207;
  }
  section {
    overflow-wrap: anywhere;
    max-height: 58dvh;
    overflow: auto;
  }
  @media (max-width: 720px) {
    .plan {
      grid-template-columns: minmax(0, 1fr);
    }
    .scroll {
      max-height: 35dvh;
    }
  }
</style>
