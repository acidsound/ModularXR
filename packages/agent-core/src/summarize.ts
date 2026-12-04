import { getModuleDescriptor, type MxrScene } from '@modularxr/scene-schema';
import { HP_WIDTH_M, auditRackOverlaps, getModuleWidthM } from './layout.js';
import { formatSeqPatternRow } from './patchOps.js';
import { formatParamValue } from './units.js';

export interface SceneSummaryModule {
  id: string;
  typeId: string;
  title?: string;
  rackId: string | null;
  params: Record<string, string>;
  sampleSource?: string;
  seqPattern?: {
    kick: string;
    snare: string;
    hat: string;
    bass: string;
  };
  seqSerialNextId?: string | null;
  seqParallelSyncId?: string | null;
}

export interface SceneSummary {
  title: string;
  bpm: number;
  stageSkinId?: string;
  masterOutput: string;
  racks: Array<{
    id: string;
    title: string;
    hpWidth: number;
    usedHp: number;
    freeHp: number;
    moduleIds: string[];
  }>;
  modules: SceneSummaryModule[];
  cables: Array<{
    id: string;
    route: string;
  }>;
  macros: Array<{ id: string; label: string; target: string }>;
  diagnostics: string[];
}

export function diagnoseSceneGraph(scene: MxrScene): string[] {
  const issues: string[] = [];

  // 1. Rack layout overlaps
  issues.push(...auditRackOverlaps(scene));

  // 2. Build incoming/outgoing maps
  const incomingByNode = new Map<string, Set<string>>();
  const outgoingByNode = new Map<string, Set<string>>();
  const adjReverse = new Map<string, Set<string>>();
  for (const cable of scene.cables) {
    if (!incomingByNode.has(cable.toNode)) incomingByNode.set(cable.toNode, new Set());
    incomingByNode.get(cable.toNode)!.add(cable.toPort);
    if (!outgoingByNode.has(cable.fromNode)) outgoingByNode.set(cable.fromNode, new Set());
    outgoingByNode.get(cable.fromNode)!.add(cable.fromPort);
    if (!adjReverse.has(cable.toNode)) adjReverse.set(cable.toNode, new Set());
    adjReverse.get(cable.toNode)!.add(cable.fromNode);
  }

  // Check reachability back from masterOutput
  const reachable = new Set<string>();
  const queue: string[] = [scene.masterOutput.nodeId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (reachable.has(cur)) continue;
    reachable.add(cur);
    for (const prev of adjReverse.get(cur) ?? []) {
      if (!reachable.has(prev)) queue.push(prev);
    }
  }

  const masterInputs = incomingByNode.get(scene.masterOutput.nodeId);
  const masterMod = scene.modules.find((m) => m.id === scene.masterOutput.nodeId);
  if (masterMod?.typeId === 'MonitorSpeaker3D' && (!masterInputs || masterInputs.size === 0)) {
    issues.push(
      `Master output speaker "${scene.masterOutput.nodeId}" has no incoming audio cables (in_l / in_r). Scene will be silent.`
    );
  }

  for (const mod of scene.modules) {
    const ins = incomingByNode.get(mod.id) ?? new Set<string>();
    const outs = outgoingByNode.get(mod.id) ?? new Set<string>();

    if (mod.typeId === 'MatrixSeq16x4' && !ins.has('clk_in') && !mod.seqParallelSyncId) {
      const isSerialFollower = scene.modules.some((m) => m.seqSerialNextId === mod.id);
      if (!isSerialFollower) {
        issues.push(`Sequencer "${mod.id}" has no clk_in cable and is not linked to another sequencer.`);
      }
    }
    if (mod.typeId === 'StepEuclideanSeq' && !ins.has('clk_in')) {
      issues.push(`Euclidean sequencer "${mod.id}" has no clk_in cable.`);
    }
    if (mod.typeId === 'MultiModeLadderFilter' && !ins.has('in')) {
      issues.push(`Filter "${mod.id}" has no audio input connected to "in".`);
    }
    if (mod.typeId === 'EnvelopeADSR' && !ins.has('gate_in') && (mod.params.loop_mode ?? 0) < 0.75) {
      issues.push(`Envelope "${mod.id}" has no gate_in connected (and is not in CYCLE mode).`);
    }
    if (mod.typeId === 'DualVCA' && !ins.has('in_a') && !ins.has('in_b')) {
      issues.push(`VCA "${mod.id}" has neither in_a nor in_b connected.`);
    }
    if (
      (mod.typeId === 'WavetableVCO' || mod.typeId === 'OneshotSampler') &&
      outs.size === 0
    ) {
      issues.push(`Sound source "${mod.id}" (${mod.typeId}) has no output cables.`);
    }
    if (
      mod.typeId === 'MonitorSpeaker3D' &&
      mod.id === 'spk_l' &&
      ins.has('in_l') &&
      !outs.has('out_l') &&
      scene.masterOutput.nodeId === 'spk_r'
    ) {
      issues.push(`Left monitor "spk_l" receives audio but spk_l.out_l is not bridged to spk_r.in_l.`);
    }
    if (mod.typeId === 'MasterClockDivider' && (mod.params.run ?? 1) < 0.5) {
      issues.push(`Master clock "${mod.id}" has run=OFF.`);
    }
    if (!reachable.has(mod.id) && outs.size > 0 && mod.typeId !== 'PortalBus') {
      const desc = getModuleDescriptor(mod.typeId);
      const hasAudioOut = desc?.ports.some((p) => p.direction === 'output' && p.signalHint === 'audio');
      if (hasAudioOut) {
        issues.push(`Audio module "${mod.id}" (${mod.typeId}) does not reach masterOutput "${scene.masterOutput.nodeId}".`);
      }
    }
  }

  return issues;
}

export function summarizeScene(scene: MxrScene): SceneSummary {
  const racks = (scene.racks ?? []).map((rack) => {
    const mounted = scene.modules.filter((m) => m.rackId === rack.id);
    const usedHp = mounted.reduce((acc, m) => acc + Math.round(getModuleWidthM(m.typeId) / HP_WIDTH_M), 0);
    return {
      id: rack.id,
      title: rack.title,
      hpWidth: rack.hpWidth,
      usedHp,
      freeHp: Math.max(0, rack.hpWidth - usedHp),
      moduleIds: mounted.map((m) => m.id)
    };
  });

  const modules: SceneSummaryModule[] = scene.modules.map((mod) => {
    const formattedParams: Record<string, string> = {};
    for (const [paramId, norm] of Object.entries(mod.params)) {
      formattedParams[paramId] = formatParamValue(mod.typeId, paramId, norm);
    }
    return {
      id: mod.id,
      typeId: mod.typeId,
      ...(mod.title ? { title: mod.title } : {}),
      rackId: mod.rackId ?? null,
      params: formattedParams,
      ...(mod.sampleSource ? { sampleSource: mod.sampleSource } : {}),
      ...(mod.seqCells && mod.seqCells.length === 4
        ? {
            seqPattern: {
              kick: formatSeqPatternRow(mod.seqCells[0]),
              snare: formatSeqPatternRow(mod.seqCells[1]),
              hat: formatSeqPatternRow(mod.seqCells[2]),
              bass: formatSeqPatternRow(mod.seqCells[3])
            }
          }
        : {}),
      ...(mod.seqSerialNextId ? { seqSerialNextId: mod.seqSerialNextId } : {}),
      ...(mod.seqParallelSyncId ? { seqParallelSyncId: mod.seqParallelSyncId } : {})
    };
  });

  return {
    title: scene.title,
    bpm: scene.bpm,
    ...(scene.stageSkinId ? { stageSkinId: scene.stageSkinId } : {}),
    masterOutput: `${scene.masterOutput.nodeId}.${scene.masterOutput.portL} / ${scene.masterOutput.portR}`,
    racks,
    modules,
    cables: scene.cables.map((c) => ({
      id: c.id,
      route: `${c.fromNode}.${c.fromPort} -> ${c.toNode}.${c.toPort}`
    })),
    macros: scene.playerMacros.map((m) => ({
      id: m.id,
      label: m.label,
      target: `${m.nodeId}.${m.paramId}`
    })),
    diagnostics: diagnoseSceneGraph(scene)
  };
}
