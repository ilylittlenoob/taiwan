/** 混音群組，各自可調音量 */
export const GROUPS = ['engine', 'tyre', 'ambient', 'music', 'ui'] as const;
export type Group = (typeof GROUPS)[number];
export type GroupVolumes = Record<Group, number>;
