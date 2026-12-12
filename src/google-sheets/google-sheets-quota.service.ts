import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type GoogleRequestPriority = 'interactive' | 'background';
export type GoogleRequestContext = {
  account: string;
  priority?: GoogleRequestPriority;
};
export const GOOGLE_BUSY_MESSAGE = 'Đang có nhiều yêu cầu. Vui lòng thử lại.';

export class GoogleQuotaException extends HttpException {
  constructor(
    public readonly retryAfterMs: number,
    public readonly local = true,
  ) {
    super(GOOGLE_BUSY_MESSAGE, 429);
  }
}

/** A write rejected before execution can be retried; a timeout must be reconciled first. */
export class GoogleWriteQuotaException extends GoogleQuotaException {}

@Injectable()
export class GoogleSheetsQuotaService {
  private readonly windowMs = 60_000;
  private readonly projects = { read: [] as number[], write: [] as number[] };
  private readonly accounts = new Map<
    string,
    { read: number[]; write: number[] }
  >();
  private lastCleanup = 0;

  constructor(private readonly config: ConfigService) {}

  acquire(kind: 'read' | 'write', context: GoogleRequestContext): void {
    const now = Date.now();
    if (now - this.lastCleanup >= this.windowMs) {
      for (const [key, bucket] of this.accounts) {
        this.trim(bucket.read, now);
        this.trim(bucket.write, now);
        if (!bucket.read.length && !bucket.write.length)
          this.accounts.delete(key);
      }
      this.lastCleanup = now;
    }
    const account = this.accounts.get(context.account) ?? {
      read: [],
      write: [],
    };
    const projectTimes = this.projects[kind];
    const accountTimes = account[kind];
    this.trim(projectTimes, now);
    this.trim(accountTimes, now);
    const suffix = kind.toUpperCase();
    const projectLimit = this.setting(
      `SHEET2WEB_GOOGLE_PROJECT_${suffix}_RPM`,
      250,
      300,
    );
    const accountLimit = this.setting(
      `SHEET2WEB_GOOGLE_ACCOUNT_${suffix}_RPM`,
      50,
      60,
    );
    const background = context.priority === 'background';
    const projectBudget = background
      ? Math.max(1, projectLimit - Math.min(50, Math.floor(projectLimit / 5)))
      : projectLimit;
    const accountBudget = background
      ? Math.max(1, accountLimit - Math.min(10, Math.floor(accountLimit / 5)))
      : accountLimit;
    const waits = [
      projectTimes.length >= projectBudget
        ? projectTimes[projectTimes.length - projectBudget] +
          this.windowMs -
          now
        : 0,
      accountTimes.length >= accountBudget
        ? accountTimes[accountTimes.length - accountBudget] +
          this.windowMs -
          now
        : 0,
    ];
    if (Math.max(...waits) > 0)
      throw new GoogleQuotaException(Math.max(...waits));

    // No await between checking both budgets and consuming either: atomic in one JS instance.
    projectTimes.push(now);
    accountTimes.push(now);
    this.accounts.set(context.account, account);
  }

  private trim(times: number[], now: number) {
    while (times.length && times[0] <= now - this.windowMs) times.shift();
  }
  private setting(name: string, fallback: number, maximum: number): number {
    const value = Number(this.config.get<string>(name));
    return Number.isInteger(value) && value > 0 && value <= maximum
      ? value
      : fallback;
  }
}
