import { t } from '../i18n/en';
import { blockLabel, type IoClass } from '../model/bom';
export function materialName(key: string) {
  if (key.startsWith('io:')) {
    const [, kind, ...label] = key.split(':');
    return label.join(':') || t.bom.ioClass[kind as IoClass];
  }
  const [id, tier] = key.split('|');
  return blockLabel(id) + (tier ? ' (' + tier + ')' : '');
}
