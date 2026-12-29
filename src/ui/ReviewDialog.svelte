<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { t } from '../i18n/en';
  let {
    title,
    close,
    children,
    wide = false,
  }: { wide?: boolean; title: string; close: () => void; children: Snippet } = $props();
  let dialog: HTMLDialogElement;
  onMount(() => {
    dialog.showModal();
    return () => dialog.close();
  });
</script>

<dialog class:wide bind:this={dialog} aria-label={title} oncancel={close} data-testid="review-dialog">
  <header>
    <strong>{title}</strong><button class="link" aria-label={t.close} onclick={close}>✕</button>
  </header>
  {@render children()}
</dialog>

<style>
  dialog {
    background: var(--bg);
    color: var(--text);
    text-transform: none;
    letter-spacing: normal;
    font-size: 13px;
    border: 1px solid var(--border);
    border-radius: 12px;
    width: min(560px, 92vw);
    max-height: 85dvh;
    margin: auto;
    padding: 20px;
    overflow-wrap: anywhere;
  }
  dialog.wide {
    width: min(1040px, 96vw);
  }
  dialog::backdrop {
    background: #07101bd4;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 1.18em;
    margin-bottom: 12px;
  }
  dialog :global(.actions) {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    justify-content: flex-end;
    margin-top: 16px;
  }
  dialog :global(summary) {
    cursor: pointer;
  }
</style>
