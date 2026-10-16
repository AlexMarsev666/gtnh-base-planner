import registry from './block-registry.generated.json' with { type: 'json' };
import hatchMids from './hatch-mids.generated.json' with { type: 'json' };

/**
 * The ids the .schematic export writes (see `schematicIds.ts`). This module is the only place that holds the
 * JSON, and `loadSchematicIds` imports it dynamically, so the tables stay out of the main script and the catalog
 * chunk until an export asks for them.
 */
export const blocks: Readonly<Record<string, string>> = registry.blocks;
export const controllers: Readonly<Record<string, number>> = registry.controllers;
export const hatches: Readonly<Record<string, Readonly<Record<string, number>>>> = hatchMids.kinds;
export const hatchBlocks: Readonly<Record<string, number>> = hatchMids.blocks;
