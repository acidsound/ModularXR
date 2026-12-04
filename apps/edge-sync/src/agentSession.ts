import { DurableObject } from 'cloudflare:workers';

export interface AgentSessionEnv {
  ROOM_IDLE_MS: string;
}

export interface AgentSessionBinding {
  roomId: string;
  key: string;
  agentName: string;
  expiresAt: number;
}

export class AgentSession extends DurableObject<AgentSessionEnv> {
  private binding: AgentSessionBinding | undefined;
  private readonly idleMs: number;

  constructor(ctx: DurableObjectState, env: AgentSessionEnv) {
    super(ctx, env);
    const parsed = Number(env.ROOM_IDLE_MS);
    this.idleMs = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 86_400_000;
    void ctx.blockConcurrencyWhile(async () => {
      this.binding = await ctx.storage.get<AgentSessionBinding>('session');
    });
  }

  async attach(roomId: string, key: string, agentName = 'AGENT'): Promise<void> {
    const expiresAt = Date.now() + this.idleMs;
    this.binding = { roomId, key, agentName: agentName.slice(0, 24), expiresAt };
    await this.ctx.storage.put('session', this.binding);
    await this.ctx.storage.setAlarm(expiresAt);
  }

  async read(): Promise<AgentSessionBinding | null> {
    if (!this.binding) return null;
    if (Date.now() >= this.binding.expiresAt) {
      this.binding = undefined;
      await this.ctx.storage.deleteAll();
      return null;
    }
    return this.binding;
  }

  async clear(): Promise<void> {
    this.binding = undefined;
    await this.ctx.storage.deleteAll();
  }

  async alarm(): Promise<void> {
    if (this.binding && Date.now() < this.binding.expiresAt) {
      await this.ctx.storage.setAlarm(this.binding.expiresAt);
      return;
    }
    this.binding = undefined;
    await this.ctx.storage.deleteAll();
  }
}
