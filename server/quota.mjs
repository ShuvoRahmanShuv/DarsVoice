import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const AUDIO_TOKENS_PER_SECOND = 25; // Official Gemini Live API rate: 25 audio tokens/sec
const SESSION_STALE_TIMEOUT_MS = 150_000; // Clean up orphaned sessions (>150s without heartbeat)

function getUtcDateKey(nowMs = Date.now()) {
  // Gemini RPD resets at midnight Pacific time; use UTC date key for conservative local accounting.
  return new Date(nowMs).toISOString().slice(0, 10);
}

export class FreeTierQuotaGuard {
  constructor(config, ledgerPath = null) {
    this.config = config;
    this.ledgerPath = ledgerPath ?? path.join(config.dataDir, 'quota-ledger.json');
    this.activeSessions = new Map(); // sessionId -> session record
    this.tokenEvents = []; // rolling 60s window: { ts, tokens }
    this.rateLimitedUntilMs = 0;
    this.lastRateLimitMessage = null;
    this.ledger = this._loadLedger();
  }

  _defaultLedger(dateKey = getUtcDateKey()) {
    return {
      date: dateKey,
      sessionsStarted: 0,
      totalAudioSeconds: 0,
      totalEstimatedTokens: 0,
      totalReportedPromptTokens: 0,
      totalReportedResponseTokens: 0,
    };
  }

  _loadLedger() {
    const today = getUtcDateKey();
    try {
      if (fs.existsSync(this.ledgerPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8'));
        if (parsed && parsed.date === today) {
          return { ...this._defaultLedger(today), ...parsed };
        }
      }
    } catch {
      // Corrupt ledger resets safely to today's baseline
    }
    return this._defaultLedger(today);
  }

  _saveLedger() {
    try {
      fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true });
      fs.writeFileSync(this.ledgerPath, JSON.stringify(this.ledger, null, 2), 'utf8');
    } catch {
      // Non-fatal in read-only test contexts
    }
  }

  _rollDayIfNeeded(nowMs = Date.now()) {
    const today = getUtcDateKey(nowMs);
    if (this.ledger.date !== today) {
      this.ledger = this._defaultLedger(today);
      this._saveLedger();
    }
  }

  _prune(nowMs = Date.now()) {
    this._rollDayIfNeeded(nowMs);
    const cutoff = nowMs - 60_000;
    while (this.tokenEvents.length > 0 && this.tokenEvents[0].ts < cutoff) {
      this.tokenEvents.shift();
    }
    for (const [id, session] of this.activeSessions.entries()) {
      if (nowMs - session.lastHeartbeatMs > SESSION_STALE_TIMEOUT_MS) {
        this.activeSessions.delete(id);
      }
    }
  }

  getRollingTpm(nowMs = Date.now()) {
    this._prune(nowMs);
    return this.tokenEvents.reduce((acc, ev) => acc + ev.tokens, 0);
  }

  checkCanStartSession(nowMs = Date.now()) {
    this._prune(nowMs);

    if (nowMs < this.rateLimitedUntilMs) {
      const waitSec = Math.ceil((this.rateLimitedUntilMs - nowMs) / 1000);
      return {
        allowed: false,
        code: 'UPSTREAM_COOLDOWN',
        message: `Free-tier rate-limit cooldown active (${waitSec}s remaining). ${this.lastRateLimitMessage || ''}`.trim(),
      };
    }

    if (this.activeSessions.size >= this.config.maxConcurrentSessions) {
      return {
        allowed: false,
        code: 'MAX_CONCURRENT_SESSIONS',
        message: `Free-tier guard allows at most ${this.config.maxConcurrentSessions} active translation session at a time. Stop the existing session first.`,
      };
    }

    if (this.ledger.sessionsStarted >= this.config.dailySessionLimit) {
      return {
        allowed: false,
        code: 'DAILY_SESSION_CAP',
        message: `Daily local free-tier safety limit reached (${this.ledger.sessionsStarted}/${this.config.dailySessionLimit} sessions today).`,
      };
    }

    const dailyMinutesUsed = this.ledger.totalAudioSeconds / 60;
    if (dailyMinutesUsed >= this.config.dailyMinutesLimit) {
      return {
        allowed: false,
        code: 'DAILY_MINUTES_CAP',
        message: `Daily audio budget reached (${dailyMinutesUsed.toFixed(1)}/${this.config.dailyMinutesLimit} minutes today).`,
      };
    }

    const rollingTpm = this.getRollingTpm(nowMs);
    const softCeiling = Math.floor(this.config.freeTierTpmLimit * this.config.tpmSafetyRatio);
    if (rollingTpm >= softCeiling) {
      return {
        allowed: false,
        code: 'TPM_GUARDRAIL',
        message: `Rolling 60s token usage (${rollingTpm.toLocaleString()} TPM) reached local safety cap (${softCeiling.toLocaleString()} / ${this.config.freeTierTpmLimit.toLocaleString()} TPM). Wait briefly and retry.`,
      };
    }

    return { allowed: true };
  }

  startSession({ targetLanguage, voiceId, estimatedSetupTokens = 350 }, nowMs = Date.now()) {
    const check = this.checkCanStartSession(nowMs);
    if (!check.allowed) {
      return { ok: false, error: check };
    }

    const sessionId = crypto.randomUUID();
    const record = {
      id: sessionId,
      targetLanguage,
      voiceId,
      startedAtMs: nowMs,
      lastHeartbeatMs: nowMs,
      audioSecondsStreamed: 0,
      reportedPromptTokens: 0,
      reportedResponseTokens: 0,
    };
    this.activeSessions.set(sessionId, record);

    this.ledger.sessionsStarted += 1;
    this.ledger.totalEstimatedTokens += estimatedSetupTokens;
    this.tokenEvents.push({ ts: nowMs, tokens: estimatedSetupTokens });
    this._saveLedger();

    return { ok: true, sessionId, status: this.getStatus(nowMs) };
  }

  recordHeartbeat(
    sessionId,
    { deltaAudioSeconds = 0, reportedPromptTokens = 0, reportedResponseTokens = 0 } = {},
    nowMs = Date.now()
  ) {
    this._prune(nowMs);
    const session = this.activeSessions.get(sessionId);
    if (!session) {
      return { ok: false, status: this.getStatus(nowMs) };
    }

    const safeDeltaSec = Math.max(0, Math.min(Number(deltaAudioSeconds) || 0, 30));
    const estimatedInputTokens = Math.round(safeDeltaSec * AUDIO_TOKENS_PER_SECOND);

    session.lastHeartbeatMs = nowMs;
    session.audioSecondsStreamed += safeDeltaSec;

    if (estimatedInputTokens > 0) {
      this.tokenEvents.push({ ts: nowMs, tokens: estimatedInputTokens });
      this.ledger.totalAudioSeconds += safeDeltaSec;
      this.ledger.totalEstimatedTokens += estimatedInputTokens;
    }

    const promptTok = Math.max(0, Number(reportedPromptTokens) || 0);
    const respTok = Math.max(0, Number(reportedResponseTokens) || 0);
    if (promptTok > session.reportedPromptTokens) {
      this.ledger.totalReportedPromptTokens += promptTok - session.reportedPromptTokens;
      session.reportedPromptTokens = promptTok;
    }
    if (respTok > session.reportedResponseTokens) {
      this.ledger.totalReportedResponseTokens += respTok - session.reportedResponseTokens;
      session.reportedResponseTokens = respTok;
    }

    this._saveLedger();

    const rollingTpm = this.getRollingTpm(nowMs);
    const warning =
      rollingTpm >= Math.floor(this.config.freeTierTpmLimit * 0.75)
        ? `Approaching Free Tier TPM limit (${rollingTpm.toLocaleString()} / ${this.config.freeTierTpmLimit.toLocaleString()} TPM).`
        : null;

    return { ok: true, warning, status: this.getStatus(nowMs) };
  }

  recordUpstreamRateLimit(message, cooldownSeconds = 60, nowMs = Date.now()) {
    this.rateLimitedUntilMs = Math.max(this.rateLimitedUntilMs, nowMs + cooldownSeconds * 1000);
    this.lastRateLimitMessage = message || 'Gemini API Free Tier rate limit reached.';
  }

  endSession(sessionId, nowMs = Date.now()) {
    this._prune(nowMs);
    const existed = this.activeSessions.delete(sessionId);
    return { ok: existed, status: this.getStatus(nowMs) };
  }

  getStatus(nowMs = Date.now()) {
    this._prune(nowMs);
    const rollingTpm = this.getRollingTpm(nowMs);
    const softTpmCap = Math.floor(this.config.freeTierTpmLimit * this.config.tpmSafetyRatio);
    const dailyMinutesUsed = Number((this.ledger.totalAudioSeconds / 60).toFixed(2));
    const cooldownRemainingSec =
      nowMs < this.rateLimitedUntilMs ? Math.ceil((this.rateLimitedUntilMs - nowMs) / 1000) : 0;

    return {
      tier: 'FREE_TIER_ONLY',
      budgetUsd: 0,
      model: this.config.translateModel,
      activeSessions: this.activeSessions.size,
      maxConcurrentSessions: this.config.maxConcurrentSessions,
      rollingTpm,
      freeTierTpmLimit: this.config.freeTierTpmLimit,
      softTpmCap,
      tpmUtilizationPct: Math.min(100, Math.round((rollingTpm / this.config.freeTierTpmLimit) * 100)),
      todayDateUtc: this.ledger.date,
      sessionsStartedToday: this.ledger.sessionsStarted,
      dailySessionLimit: this.config.dailySessionLimit,
      dailyMinutesUsed,
      dailyMinutesLimit: this.config.dailyMinutesLimit,
      totalEstimatedTokensToday: this.ledger.totalEstimatedTokens,
      cooldownRemainingSec,
      lastRateLimitMessage: cooldownRemainingSec > 0 ? this.lastRateLimitMessage : null,
    };
  }
}
