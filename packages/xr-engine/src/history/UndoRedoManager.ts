import type { MxrScene } from '@modularxr/scene-schema';

export interface HistoryEntry {
  label: string;
  beforeJson: string;
  afterJson: string;
}

export class UndoRedoManager {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private pendingBeforeJson: string | null = null;
  private pendingLabel = '';
  private readonly maxEntries: number;

  constructor(maxEntries = 100) {
    this.maxEntries = maxEntries;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.pendingBeforeJson = null;
    this.pendingLabel = '';
  }

  /**
   * Call at the start of a continuous gesture (knob/fader turn, module/rack drag)
   * or right before a discrete mutation so intermediate drag ticks collapse into one undo step.
   */
  beginTransaction(scene: MxrScene, label: string): void {
    if (this.pendingBeforeJson === null) {
      this.pendingBeforeJson = JSON.stringify(scene);
      this.pendingLabel = label;
    }
  }

  /**
   * Commit a pending gesture transaction if and only if the serialized scene actually changed.
   */
  commitTransaction(scene: MxrScene, overrideLabel?: string): boolean {
    if (this.pendingBeforeJson === null) return false;
    const beforeJson = this.pendingBeforeJson;
    const label = overrideLabel ?? this.pendingLabel;
    this.pendingBeforeJson = null;
    this.pendingLabel = '';

    const afterJson = JSON.stringify(scene);
    if (beforeJson === afterJson) return false;

    this.undoStack.push({ label, beforeJson, afterJson });
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    return true;
  }

  cancelTransaction(): void {
    this.pendingBeforeJson = null;
    this.pendingLabel = '';
  }

  /**
   * Execute a discrete synchronous mutation as a single undoable step.
   */
  recordMutation(scene: MxrScene, label: string, mutateFn: () => void): boolean {
    const beforeJson = JSON.stringify(scene);
    mutateFn();
    const afterJson = JSON.stringify(scene);
    if (beforeJson === afterJson) return false;

    this.undoStack.push({ label, beforeJson, afterJson });
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    return true;
  }

  undo(): { scene: MxrScene; label: string } | null {
    this.cancelTransaction();
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push(entry);
    return {
      scene: JSON.parse(entry.beforeJson) as MxrScene,
      label: entry.label
    };
  }

  redo(): { scene: MxrScene; label: string } | null {
    this.cancelTransaction();
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push(entry);
    return {
      scene: JSON.parse(entry.afterJson) as MxrScene,
      label: entry.label
    };
  }
}
