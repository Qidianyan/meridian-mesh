import type { BudgetLimits, BudgetSnapshot } from './types';

export const DEFAULT_BUDGET_LIMITS: BudgetLimits = {
  maxSteps: 10,
  maxCompositionDepth: 3,
  maxAgentCalls: 8,
  maxRemoteCalls: 3,
  maxCallsPerPeer: 2,
  maxExecutionMs: 60_000,
};

export class ExecutionBudgetError extends Error {
  public readonly code: 'STEP_LIMIT' | 'DEPTH_LIMIT' | 'AGENT_LIMIT' | 'REMOTE_LIMIT' | 'PEER_LIMIT' | 'TIMEOUT';

  constructor(
    code: 'STEP_LIMIT' | 'DEPTH_LIMIT' | 'AGENT_LIMIT' | 'REMOTE_LIMIT' | 'PEER_LIMIT' | 'TIMEOUT',
    message: string
  ) {
    super(message);
    this.name = 'ExecutionBudgetError';
    this.code = code;
  }
}

export class ExecutionBudget {
  private readonly limits: BudgetLimits;
  private readonly startedAt: number;
  private stepsUsed = 0;
  private agentCalls = 0;
  private remoteCalls = 0;
  private depth = 0;
  private readonly peerCounts = new Map<string, number>();
  private readonly unknownWriteIds = new Set<string>();

  constructor(limits: Partial<BudgetLimits> = {}, now = Date.now()) {
    const merged = { ...DEFAULT_BUDGET_LIMITS, ...limits };
    const positiveInt = (val: number, fallback: number) =>
      Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
    this.limits = {
      maxSteps: positiveInt(merged.maxSteps, DEFAULT_BUDGET_LIMITS.maxSteps),
      maxCompositionDepth: positiveInt(merged.maxCompositionDepth, DEFAULT_BUDGET_LIMITS.maxCompositionDepth),
      maxAgentCalls: positiveInt(merged.maxAgentCalls, DEFAULT_BUDGET_LIMITS.maxAgentCalls),
      maxRemoteCalls: positiveInt(merged.maxRemoteCalls, DEFAULT_BUDGET_LIMITS.maxRemoteCalls),
      maxCallsPerPeer: positiveInt(merged.maxCallsPerPeer, DEFAULT_BUDGET_LIMITS.maxCallsPerPeer),
      maxExecutionMs: positiveInt(merged.maxExecutionMs, DEFAULT_BUDGET_LIMITS.maxExecutionMs),
    };
    this.startedAt = now;
  }

  checkDeadline(now = Date.now()): void {
    const elapsed = now - this.startedAt;
    if (elapsed > this.limits.maxExecutionMs) {
      throw new ExecutionBudgetError(
        'TIMEOUT',
        `Execution time exceeded runtime limit (${this.limits.maxExecutionMs}ms).`
      );
    }
  }

  consumeStep(now = Date.now()): void {
    this.checkDeadline(now);
    if (this.stepsUsed >= this.limits.maxSteps) {
      throw new ExecutionBudgetError(
        'STEP_LIMIT',
        `Execution stopped: step budget (${this.limits.maxSteps}) exhausted.`
      );
    }
    this.stepsUsed += 1;
  }

  consumeAgentCall(now = Date.now()): void {
    this.checkDeadline(now);
    if (this.agentCalls >= this.limits.maxAgentCalls) {
      throw new ExecutionBudgetError(
        'AGENT_LIMIT',
        `Execution stopped: agent invocation limit (${this.limits.maxAgentCalls}) reached.`
      );
    }
    this.agentCalls += 1;
  }

  enterCompositionDepth(nextDepth: number, now = Date.now()): void {
    this.checkDeadline(now);
    if (nextDepth > this.limits.maxCompositionDepth) {
      throw new ExecutionBudgetError(
        'DEPTH_LIMIT',
        `Execution stopped: composition depth (${nextDepth}) exceeds maximum (${this.limits.maxCompositionDepth}).`
      );
    }
    this.depth = Math.max(this.depth, nextDepth);
  }

  consumeRemoteCall(peerKey: string, now = Date.now()): void {
    this.checkDeadline(now);
    if (this.remoteCalls >= this.limits.maxRemoteCalls) {
      throw new ExecutionBudgetError(
        'REMOTE_LIMIT',
        `Execution stopped: remote peer call budget (${this.limits.maxRemoteCalls}) exhausted.`
      );
    }
    const prior = this.peerCounts.get(peerKey) ?? 0;
    if (prior >= this.limits.maxCallsPerPeer) {
      throw new ExecutionBudgetError(
        'PEER_LIMIT',
        `Execution stopped: peer '${peerKey}' reached max calls per query (${this.limits.maxCallsPerPeer}).`
      );
    }
    this.remoteCalls += 1;
    this.peerCounts.set(peerKey, prior + 1);
  }

  /**
   * MVP Profile 0.3 §3.1: Never auto-retry a write whose outcome became unknown after disconnect/timeout.
   */
  markWriteOutcomeUnknown(requestId: string): void {
    this.unknownWriteIds.add(requestId);
  }

  canRetryWrite(requestId: string): boolean {
    return !this.unknownWriteIds.has(requestId);
  }

  snapshot(now = Date.now()): BudgetSnapshot {
    return {
      stepsUsed: this.stepsUsed,
      maxSteps: this.limits.maxSteps,
      agentCalls: this.agentCalls,
      maxAgentCalls: this.limits.maxAgentCalls,
      remoteCalls: this.remoteCalls,
      maxRemoteCalls: this.limits.maxRemoteCalls,
      depth: this.depth,
      maxCompositionDepth: this.limits.maxCompositionDepth,
      elapsedMs: Math.max(0, now - this.startedAt),
      maxExecutionMs: this.limits.maxExecutionMs,
    };
  }
}
