import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { DEFAULT_HATCH_COLORS } from '../model/colors';
import type { SceneModel } from '../model/render/types';
import { createSimpleProvider } from './simple';
import { createSiteGround } from './siteGround';

it('reuses unchanged floors and disposes the old instances when the height changes', () => {
  const content = new THREE.Group();
  const ground = createSiteGround(content);
  const provider = createSimpleProvider();
  const model: SceneModel = {
    voxels: [],
    hatches: [],
    pipes: null,
    colors: DEFAULT_HATCH_COLORS,
    bounds: { min: [0, 0, 0], max: [2, 1, 2] },
  };
  function build(y: number) {
    content.clear();
    ground.build({ ...model, floor: { size: [2, 2], y, holes: [[0, 0]], blockId: 'stone' } }, provider);
    return content.children[0].children[0] as THREE.InstancedMesh;
  }
  try {
    const first = build(-1);
    expect(first.count).toBe(3);
    const disposed = vi.fn();
    first.addEventListener('dispose', disposed);
    expect(build(-1)).toBe(first);
    expect(disposed).not.toHaveBeenCalled();
    const moved = build(-2);
    expect(disposed).toHaveBeenCalledOnce();
    const matrix = new THREE.Matrix4();
    moved.getMatrixAt(0, matrix);
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).y).toBe(-1);
  } finally {
    ground.dispose();
    provider.dispose();
  }
});
