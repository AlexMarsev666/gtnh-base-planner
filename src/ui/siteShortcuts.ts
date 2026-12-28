import { get } from 'svelte/store';
import { site, siteGroup, sitePort } from '../state/site';
import { inTablist, isTyping, siteKeyAction } from './keys';
import {
  autoPlaceSelectedPort,
  frameSelected,
  liftSelectedStep,
  moveSelected,
  removeSelected,
  rotateSelected,
} from './siteEditing';
import { redoSite, undoSite } from './siteHistory';

/** The app handles modal state and Escape before dispatching template shortcuts. */
export function handleSiteShortcut(e: KeyboardEvent) {
  if (isTyping(e) || inTablist(e)) return;
  const action = siteKeyAction(e);
  if (!action) return;
  if (action.type === 'undo' || action.type === 'redo') {
    e.preventDefault();
    if (action.type === 'redo') redoSite();
    else undoSite();
    return;
  }
  const gid = get(siteGroup);
  const pid = get(sitePort);
  const current = get(site);
  if (!current.groups.some((g) => g.id === gid) && !current.ports.some((p) => p.id === pid)) return;
  e.preventDefault();
  if (action.type === 'move') moveSelected(action.key, action.far);
  else if (action.type === 'rotate') rotateSelected(action.turns);
  else if (action.type === 'lift') liftSelectedStep(action.dy, action.far);
  else if (action.type === 'auto') autoPlaceSelectedPort();
  else if (action.type === 'frame') frameSelected();
  else removeSelected();
}
