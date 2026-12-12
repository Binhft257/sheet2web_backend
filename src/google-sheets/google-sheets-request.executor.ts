import {
  BadRequestException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  GOOGLE_BUSY_MESSAGE,
  GoogleQuotaException,
  GoogleWriteQuotaException,
  GoogleSheetsQuotaService,
  type GoogleRequestContext,
} from './google-sheets-quota.service';

export function googleErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as {
    code?: unknown;
    response?: { status?: unknown };
  };
  const status = candidate.response?.status ?? candidate.code;
  return typeof status === 'number' ? status : undefined;
}

export function isGoogleQuotaError(error: unknown): boolean {
  if (googleErrorStatus(error) === 429) return true;
  const payload = (
    error as {
      response?: {
        data?: {
          error?: {
            errors?: Array<{ reason?: string }>;
            details?: Array<{ reason?: string }>;
          };
        };
      };
    }
  )?.response?.data?.error;
  return (
    googleErrorStatus(error) === 403 &&
    [...(payload?.errors ?? []), ...(payload?.details ?? [])].some(
      ({ reason }) =>
        [
          'rateLimitExceeded',
          'userRateLimitExceeded',
          'RATE_LIMIT_EXCEEDED',
        ].includes(reason ?? ''),
    )
  );
}

/** A denied read may need OAuth; configuration and quota errors do not. */
export function canRequestGoogleAccess(error: unknown): boolean {
  if (![403, 404].includes(googleErrorStatus(error) ?? 0)) return false;
  const payload = (
    error as {
      response?: {
        data?: {
          error?: {
            errors?: Array<{ reason?: string }>;
            details?: Array<{ reason?: string }>;
          };
        };
      };
    }
  ).response?.data?.error;
  const excluded = new Set([
    'accessNotConfigured',
    'SERVICE_DISABLED',
    'API_KEY_INVALID',
    'API_KEY_SERVICE_BLOCKED',
    'API_KEY_HTTP_REFERRER_BLOCKED',
    'API_KEY_IP_ADDRESS_BLOCKED',
    'rateLimitExceeded',
    'userRateLimitExceeded',
    'dailyLimitExceeded',
    'RATE_LIMIT_EXCEEDED',
  ]);
  return ![...(payload?.errors ?? []), ...(payload?.details ?? [])].some(
    ({ reason }) => reason && excluded.has(reason),
  );
}

/** One shared gate for metadata, grid, preview and legacy reads. */
@Injectable()
export class GoogleSheetsRequestExecutor {
  private active = 0;
  constructor(private readonly quota: GoogleSheetsQuotaService) {}

  async runWrite<T>(
    operation: () => Promise<T>,
    context: GoogleRequestContext,
  ): Promise<T> {
    try {
      await this.acquire(context);
    } catch (error) {
      if (error instanceof ServiceUnavailableException)
        throw new GoogleWriteQuotaException(1000);
      throw error;
    }
    try {
      try {
        this.quota.acquire('write', context);
      } catch (error) {
        if (error instanceof GoogleQuotaException)
          throw new GoogleWriteQuotaException(error.retryAfterMs);
        throw error;
      }
      return await operation();
    } catch (error) {
      if (isGoogleQuotaError(error))
        throw new GoogleWriteQuotaException(60_000, false);
      throw error;
    } finally {
      this.release();
    }
  }
  private readonly waiting: Array<{
    resolve: () => void;
    priority: GoogleRequestContext['priority'];
  }> = [];
  private readonly concurrency = 2;

  async run<T>(
    operation: () => Promise<T>,
    context: GoogleRequestContext = { account: 'public-api-key' },
  ): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.acquire(context);
      let failure: unknown;
      try {
        this.quota.acquire('read', context);
        return await operation();
      } catch (error) {
        failure = error;
      } finally {
        this.release();
      }
      if (failure instanceof HttpException) throw failure;
      const status = googleErrorStatus(failure);
      const quotaError = isGoogleQuotaError(failure);
      if (!quotaError && (status === 400 || status === 403 || status === 404)) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message:
            'Không đọc được Google Sheets. Kiểm tra quyền truy cập, tab và phạm vi đã chọn.',
          ...(canRequestGoogleAccess(failure)
            ? { code: 'GOOGLE_SHEETS_ACCESS_REQUIRED' }
            : {}),
        });
      }
      const temporary =
        quotaError ||
        status === undefined ||
        status === 408 ||
        status === 429 ||
        status >= 500;
      if (!temporary || attempt === 2) {
        if (quotaError) throw new GoogleQuotaException(60_000, false);
        // Do not expose Google's response, request URL/API key, cell values or formulas.
        throw new ServiceUnavailableException(
          'Google Sheets tạm thời không khả dụng. Vui lòng thử lại sau.',
        );
      }
      await this.delay(
        (quotaError ? 1000 : 250) * 2 ** attempt +
          Math.floor(Math.random() * 250),
      );
    }
    throw new ServiceUnavailableException('Không thể đọc Google Sheets.');
  }

  private acquire(context: GoogleRequestContext): Promise<void> {
    if (this.active < this.concurrency) {
      this.active++;
      return Promise.resolve();
    }
    if (this.waiting.length >= 50)
      throw new ServiceUnavailableException(GOOGLE_BUSY_MESSAGE);
    return new Promise((resolve) =>
      this.waiting.push({ resolve, priority: context.priority }),
    );
  }

  private release() {
    const preferred = this.waiting.findIndex(
      (item) => item.priority !== 'background',
    );
    const next = this.waiting.splice(preferred < 0 ? 0 : preferred, 1)[0];
    if (next) next.resolve();
    else this.active--;
  }

  protected delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
