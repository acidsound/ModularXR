export const CMD_RING_CAPACITY = 256;
export const CMD_RING_STRIDE_WORDS = 8;
export const CMD_RING_HEADER_WORDS = 4;

export const CMD_OP_SET_PARAM = 1;
export const CMD_OP_MORPH_1D = 2;
export const CMD_OP_MORPH_3D = 3;
export const CMD_OP_SET_BPM = 4;
export const CMD_OP_SET_SEQ_STEP = 5;

export const TELEM_MAX_NODES = 32;
export const TELEM_MAX_PORTS = 8;
export const TELEM_SCOPE_SAMPLES = 256;

// Must match MxTelemetrySnapshot exact byte layout in C++:
// header (seq, pad0, pad1, pad2 = 4 ints) +
// 8 scalar fields (rmsL, rmsR, peakL, peakR, bpm, stepIndex, activeNodes, activeFeedbackSccs) +
// 256 portVoltages + 256 scopeL + 256 scopeR = 4 + 8 + 256 + 512 = 780 32-bit words
export const TELEM_HEADER_WORDS = 4;
export const TELEM_BODY_WORDS = 8 + TELEM_MAX_NODES * TELEM_MAX_PORTS + TELEM_SCOPE_SAMPLES * 2;
export const TELEM_TOTAL_BYTES = (TELEM_HEADER_WORDS + TELEM_BODY_WORDS) * 4;

export interface TelemetryFrame {
  rmsL: number;
  rmsR: number;
  peakL: number;
  peakR: number;
  bpm: number;
  stepIndex: number;
  activeNodes: number;
  activeFeedbackSccs: number;
  portVoltages: Float32Array;
  scopeL: Float32Array;
  scopeR: Float32Array;
}

export function createEmptyTelemetryFrame(): TelemetryFrame {
  return {
    rmsL: 0,
    rmsR: 0,
    peakL: 0,
    peakR: 0,
    bpm: 124,
    stepIndex: 0,
    activeNodes: 0,
    activeFeedbackSccs: 0,
    portVoltages: new Float32Array(TELEM_MAX_NODES * TELEM_MAX_PORTS),
    scopeL: new Float32Array(TELEM_SCOPE_SAMPLES),
    scopeR: new Float32Array(TELEM_SCOPE_SAMPLES)
  };
}

export function createCommandRingBuffer(): SharedArrayBuffer {
  const bytes = (CMD_RING_HEADER_WORDS + CMD_RING_CAPACITY * CMD_RING_STRIDE_WORDS) * 4;
  return new SharedArrayBuffer(bytes);
}

export function createTelemetrySharedBuffer(): SharedArrayBuffer {
  return new SharedArrayBuffer(TELEM_TOTAL_BYTES);
}

export class CommandRingWriter {
  private readonly header: Int32Array;
  private readonly u32: Uint32Array;
  private readonly f32: Float32Array;
  private readonly mask = CMD_RING_CAPACITY - 1;

  constructor(sab: SharedArrayBuffer) {
    this.header = new Int32Array(sab, 0, CMD_RING_HEADER_WORDS);
    this.u32 = new Uint32Array(sab, CMD_RING_HEADER_WORDS * 4);
    this.f32 = new Float32Array(sab, CMD_RING_HEADER_WORDS * 4);
  }

  private enqueue(op: number, u0: number, u1: number, f0: number, f1: number, f2: number): boolean {
    const write = Atomics.load(this.header, 0);
    const read = Atomics.load(this.header, 1);
    if (write - read >= CMD_RING_CAPACITY) {
      Atomics.add(this.header, 3, 1);
      return false;
    }
    const base = (write & this.mask) * CMD_RING_STRIDE_WORDS;
    this.u32[base + 0] = op;
    this.u32[base + 1] = u0;
    this.u32[base + 2] = u1;
    this.f32[base + 3] = f0;
    this.f32[base + 4] = f1;
    this.f32[base + 5] = f2;
    Atomics.store(this.header, 0, write + 1);
    return true;
  }

  pushSetParam(nodeIdx: number, paramIdx: number, normalized: number): boolean {
    return this.enqueue(CMD_OP_SET_PARAM, nodeIdx, paramIdx, normalized, 0, 0);
  }

  pushMorph1D(t: number): boolean {
    return this.enqueue(CMD_OP_MORPH_1D, 0, 0, t, 0, 0);
  }

  pushMorph3D(x: number, y: number, z: number): boolean {
    return this.enqueue(CMD_OP_MORPH_3D, 0, 0, x, y, z);
  }

  pushSetBpm(bpm: number): boolean {
    return this.enqueue(CMD_OP_SET_BPM, 0, 0, bpm, 0, 0);
  }

  pushSetSeqStep(nodeIdx: number, row: number, step: number, state: number): boolean {
    const packed = ((row & 0xff) << 16) | ((step & 0xff) << 8) | (state & 0xff);
    return this.enqueue(CMD_OP_SET_SEQ_STEP, nodeIdx, packed, 0, 0, 0);
  }
}

export class CommandRingReader {
  private readonly header: Int32Array;
  private readonly u32: Uint32Array;
  private readonly f32: Float32Array;
  private readonly mask = CMD_RING_CAPACITY - 1;

  constructor(sab: SharedArrayBuffer) {
    this.header = new Int32Array(sab, 0, CMD_RING_HEADER_WORDS);
    this.u32 = new Uint32Array(sab, CMD_RING_HEADER_WORDS * 4);
    this.f32 = new Float32Array(sab, CMD_RING_HEADER_WORDS * 4);
  }

  drain(
    onCommand: (op: number, u0: number, u1: number, f0: number, f1: number, f2: number) => void
  ): number {
    const write = Atomics.load(this.header, 0);
    let read = Atomics.load(this.header, 1);
    let count = 0;
    while (read < write) {
      const base = (read & this.mask) * CMD_RING_STRIDE_WORDS;
      onCommand(
        this.u32[base + 0]!,
        this.u32[base + 1]!,
        this.u32[base + 2]!,
        this.f32[base + 3]!,
        this.f32[base + 4]!,
        this.f32[base + 5]!
      );
      read++;
      count++;
    }
    if (count > 0) {
      Atomics.store(this.header, 1, read);
    }
    return count;
  }
}

export class TelemetrySharedWriter {
  private readonly seq: Int32Array;
  private readonly bodyU32: Uint32Array;
  private readonly bodyF32: Float32Array;

  constructor(sab: SharedArrayBuffer) {
    this.seq = new Int32Array(sab, 0, TELEM_HEADER_WORDS);
    this.bodyU32 = new Uint32Array(sab, TELEM_HEADER_WORDS * 4, TELEM_BODY_WORDS);
    this.bodyF32 = new Float32Array(sab, TELEM_HEADER_WORDS * 4, TELEM_BODY_WORDS);
  }

  publishFromWasmMemory(memBuffer: ArrayBufferLike, byteOffset: number): void {
    const srcF32 = new Float32Array(memBuffer, byteOffset, TELEM_BODY_WORDS);
    const srcU32 = new Uint32Array(memBuffer, byteOffset, TELEM_BODY_WORDS);

    const cur = Atomics.load(this.seq, 0);
    Atomics.store(this.seq, 0, cur + 1);
    this.bodyF32.set(srcF32);
    this.bodyU32[5] = srcU32[5]!;
    this.bodyU32[6] = srcU32[6]!;
    this.bodyU32[7] = srcU32[7]!;
    Atomics.store(this.seq, 0, cur + 2);
  }
}

export class TelemetrySharedReader {
  private readonly seq: Int32Array;
  private readonly bodyU32: Uint32Array;
  private readonly bodyF32: Float32Array;

  constructor(sab: SharedArrayBuffer) {
    this.seq = new Int32Array(sab, 0, TELEM_HEADER_WORDS);
    this.bodyU32 = new Uint32Array(sab, TELEM_HEADER_WORDS * 4, TELEM_BODY_WORDS);
    this.bodyF32 = new Float32Array(sab, TELEM_HEADER_WORDS * 4, TELEM_BODY_WORDS);
  }

  read(out: TelemetryFrame): boolean {
    for (let attempt = 0; attempt < 4; attempt++) {
      const s1 = Atomics.load(this.seq, 0);
      if ((s1 & 1) !== 0 || s1 === 0) continue;

      out.rmsL = this.bodyF32[0]!;
      out.rmsR = this.bodyF32[1]!;
      out.peakL = this.bodyF32[2]!;
      out.peakR = this.bodyF32[3]!;
      out.bpm = this.bodyF32[4]!;
      out.stepIndex = this.bodyU32[5]!;
      out.activeNodes = this.bodyU32[6]!;
      out.activeFeedbackSccs = this.bodyU32[7]!;

      const portOffset = 8;
      const portCount = TELEM_MAX_NODES * TELEM_MAX_PORTS;
      out.portVoltages.set(this.bodyF32.subarray(portOffset, portOffset + portCount));

      const scopeLOffset = portOffset + portCount;
      const scopeROffset = scopeLOffset + TELEM_SCOPE_SAMPLES;
      out.scopeL.set(this.bodyF32.subarray(scopeLOffset, scopeLOffset + TELEM_SCOPE_SAMPLES));
      out.scopeR.set(this.bodyF32.subarray(scopeROffset, scopeROffset + TELEM_SCOPE_SAMPLES));

      const s2 = Atomics.load(this.seq, 0);
      if (s1 === s2) return true;
    }
    return false;
  }
}
