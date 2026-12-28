import * as THREE from 'three';
import { expect, it } from 'vitest';
import { DEFAULT_HATCH_COLORS } from '../model/colors';
import type { SceneModel } from '../model/render/types';
import type { RouteNet } from '../model/routing/routeNet';
import { createPipeRenderer } from './pipes';

function scene(...pipes: RouteNet[]): SceneModel {
  return {
    pipes,
    hatches: [],
    voxels: [],
    colors: DEFAULT_HATCH_COLORS,
    bounds: { min: [0, 0, 0], max: [3, 3, 3] },
  };
}

const net: RouteNet = {
  id: 7,
  kind: 'itemIn',
  paths: [
    [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [2, 0, 1],
    ],
  ],
  length: 4,
  connected: 0,
  total: 0,
};

function instance(mesh: THREE.InstancedMesh, index = 0) {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return {
    position: new THREE.Vector3().setFromMatrixPosition(matrix),
    scale: new THREE.Vector3().setFromMatrixScale(matrix),
  };
}

it('merges straight runs, keeps bends and maps each beam back to its net', () => {
  const pipes = createPipeRenderer();
  const { batches, updateFlows } = pipes.build(
    scene(net, {
      ...net,
      kind: 'energy',
      id: 8,
      paths: [
        [
          [0, 1, 0],
          [1, 1, 0],
        ],
      ],
    }),
    new THREE.Group(),
  );
  expect(batches).toHaveLength(1);
  const [{ mesh, netIds }] = batches;
  expect(netIds).toEqual([7, 7, 8]);
  expect(instance(mesh).position.toArray()).toEqual([1.5, 0.5, 0.5]);
  expect(instance(mesh).scale.y).toBeCloseTo(2 + 6 / 16);
  expect(instance(mesh, 2).scale.y).toBeCloseTo(1 + 3 / 16);
  expect(instance(mesh, 2).scale.x).toBeCloseTo(0.5);
  expect(updateFlows).toBeNull();
  pipes.dispose();
});

it('separates faded cubes and draws arrows only for visible flows', () => {
  const single: RouteNet = {
    ...net,
    paths: [[[0, 0, 0]]],
    length: 1,
    flows: [
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
    ],
  };
  const pipes = createPipeRenderer();
  const content = new THREE.Group();
  const { batches, updateFlows } = pipes.build(scene({ ...single, id: 9, dim: true }, single), content);
  expect(batches.map((b) => [b.netIds, b.dim, b.mesh.renderOrder])).toEqual([
    [[7], false, 0],
    [[9], true, 1],
  ]);
  updateFlows!(false);
  const arrows = content.children.find(
    (child) => !batches.some((b) => b.mesh === child),
  ) as THREE.InstancedMesh;
  expect(arrows.count).toBe(1);
  expect(instance(arrows).position.toArray()).toEqual([1, 0.5, 0.5]);
  pipes.dispose();
});

it('uses one neutral cube and one hatch stub for a shared junction', () => {
  const single: RouteNet = { ...net, paths: [[[1, 0, 0]]], length: 1 };
  const model = scene(single, { ...single, id: 8 });
  model.hatches = [{ kind: 'itemIn', cell: [0, 0, 0], face: 'east', unitIds: [1] }];
  model.junctions = [
    {
      kind: 'itemIn',
      cell: [1, 0, 0],
      hatch: [0, 0, 0],
      face: 'east',
      nets: [7, 8],
      colors: ['#ffffff', '#000000'],
    },
  ];
  const pipes = createPipeRenderer();
  const { batches } = pipes.build(model, new THREE.Group());
  expect(batches.map((b) => b.netIds)).toEqual([[-1], [-1]]);
  expect(instance(batches[1].mesh).position.toArray()).toEqual([1.5, 0.5, 0.5]);
  pipes.dispose();
});
