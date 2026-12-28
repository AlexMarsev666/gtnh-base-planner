import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { DEFAULT_HATCH_COLORS } from '../model/colors';
import { createSelectionLayer } from './selectionLayer';

it('moves both highlights and releases their meshes without disposing the shared cube', () => {
  const cube = new THREE.BoxGeometry();
  const sharedDispose = vi.spyOn(cube, 'dispose');
  const layer = createSelectionLayer(cube);
  layer.showUnits(
    {
      voxels: [{ pos: [1, 0, 0], unitIds: [1, 2], kind: 'casing', blockId: 'stone' }],
      hatches: [],
      pipes: null,
      colors: DEFAULT_HATCH_COLORS,
      bounds: { min: [0, 0, 0], max: [2, 1, 1] },
    },
    new Set([1, 2]),
  );
  layer.showCells([[1, 0, 0]]);
  const tint = layer.selection.children[0] as THREE.InstancedMesh;
  expect(tint.count).toBe(1);
  const released = vi.spyOn(tint, 'dispose');
  const line = layer.marks.children[1] as THREE.LineSegments;
  const releasedLine = vi.spyOn(line.geometry, 'dispose');
  layer.offset(2, -3);
  expect(layer.selection.position.toArray()).toEqual([2, 0, -3]);
  expect(layer.marks.position).toEqual(layer.selection.position);
  layer.showUnits(null, new Set());
  expect(released).toHaveBeenCalledOnce();
  expect(layer.marks.position.toArray()).toEqual([0, 0, 0]);
  layer.dispose();
  expect(releasedLine).toHaveBeenCalledOnce();
  expect(sharedDispose).not.toHaveBeenCalled();
  cube.dispose();
});
