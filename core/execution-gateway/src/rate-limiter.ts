// ============================================================================
// MirrorBridge — Token Bucket Rate Limiter
// ============================================================================

import type { RateLimitConfig } from '@mirrorbridge/types';

export class RateLimiter {
  private tokens: number;
  private lastRefill: number;
  private readonly maxTokens: number;
  private readonly refillRate: number; // tokens per millisecond
  private cooldownUntil = 0;

  constructor(private readonly config: RateLimitConfig) {
    this.maxTokens = config.burstSize;
    this.tokens = config.burstSize;
    this.refillRate = config.maxPerSecond / 1000;
    this.lastRefill = Date.now();
  }

  tryConsume(count: number = 1): boolean {
    const now = Date.now();

    // Check cooldown
    if (now < this.cooldownUntil) {
      return false;
    }

    // Refill tokens
    this.refill(now);

    // Try to consume
    if (this.tokens >= count) {
      this.tokens -= count;
      return true;
    }

    // Rate limited — enter cooldown
    this.cooldownUntil = now + this.config.cooldownMs;
    return false;
  }

  getAvailableTokens(): number {
    this.refill(Date.now());
    return Math.floor(this.tokens);
  }

  reset(): void {
    this.tokens = this.maxTokens;
    this.lastRefill = Date.now();
    this.cooldownUntil = 0;
  }

  private refill(now: number): void {
    const elapsed = now - this.lastRefill;
    const newTokens = elapsed * this.refillRate;
    this.tokens = Math.min(this.maxTokens, this.tokens + newTokens);
    this.lastRefill = now;
  }
}
