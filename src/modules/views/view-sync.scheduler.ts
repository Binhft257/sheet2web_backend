import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { View } from './entities/view.entity';
import { ViewStatusEnum } from '../../common/enums/database.enums';
import { ViewsService } from './views.service';
import { ViewPresenceService } from './view-presence.service';
import {
  GoogleQuotaException,
  type GoogleRequestPriority,
} from '../../google-sheets/google-sheets-quota.service';

/** In-process scheduler for the current single-instance MVP deployment. */
@Injectable()
export class ViewSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ViewSyncScheduler.name);
  private readonly dueAt = new Map<string, number>();
  private readonly failures = new Map<string, number>();
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  private readonly running = new Map<string, Promise<void>>();
  private readonly requiredRefresh = new Set<string>();

  constructor(
    @InjectDataSource() private readonly database: DataSource,
    private readonly views: ViewsService,
    private readonly config: ConfigService,
    private readonly presence: ViewPresenceService,
  ) {}

  onModuleInit() {
    if (this.config.get<string>('SHEET2WEB_SYNC_ENABLED') === 'false') return;
    this.timer = setInterval(() => void this.tick(), 5000);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const pages = await this.database.manager.find(View, {
        select: { id: true, ownerId: true, refreshIntervalSeconds: true },
        where: { status: ViewStatusEnum.PUBLISHED, deletedAt: IsNull() },
      });
      const active = new Set(pages.map((page) => page.id));
      for (const id of this.dueAt.keys())
        if (!active.has(id)) {
          this.dueAt.delete(id);
          this.failures.delete(id);
          this.requiredRefresh.delete(id);
        }
      const now = Date.now();
      const due = pages
        .filter((page) => {
          if (
            !this.presence.hasViewers(page.id) &&
            !this.requiredRefresh.has(page.id)
          )
            return false;
          if (!this.dueAt.has(page.id)) {
            let hash = 0;
            for (const letter of page.id)
              hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
            this.dueAt.set(page.id, now + (hash % this.interval(page)));
          }
          return this.dueAt.get(page.id)! <= now;
        })
        .sort((a, b) => this.dueAt.get(a.id)! - this.dueAt.get(b.id)!);
      let index = 0;
      const concurrency = this.numberSetting(
        'SHEET2WEB_SYNC_CONCURRENCY',
        2,
        1,
        4,
      );
      await Promise.all(
        Array.from({ length: Math.min(concurrency, due.length) }, async () => {
          while (index < due.length) {
            const page = due[index++];
            await this.synchronize(
              page,
              this.requiredRefresh.has(page.id) ? 'interactive' : 'background',
            );
          }
        }),
      );
    } catch {
      this.logger.warn(
        'Không thể lập lịch đồng bộ. Sẽ thử lại ở chu kỳ kế tiếp.',
      );
    } finally {
      this.ticking = false;
    }
  }

  wake(
    page: Pick<
      View,
      'id' | 'ownerId' | 'refreshIntervalSeconds' | 'lastPublishedAt'
    >,
  ) {
    if (this.config.get<string>('SHEET2WEB_SYNC_ENABLED') === 'false') return;
    const due =
      this.dueAt.get(page.id) ??
      (page.lastPublishedAt?.getTime() ?? 0) + this.interval(page);
    if (due <= Date.now()) void this.synchronize(page, 'interactive');
    else this.dueAt.set(page.id, due);
  }

  isSyncing(viewId: string): boolean {
    return this.running.has(viewId);
  }

  async refreshAfterWrite(page: Pick<View, 'id' | 'ownerId'>) {
    this.requiredRefresh.add(page.id);
    await this.synchronize(
      { ...page, refreshIntervalSeconds: 60 },
      'interactive',
    );
  }

  private synchronize(
    page: Pick<View, 'id' | 'ownerId' | 'refreshIntervalSeconds'>,
    priority: GoogleRequestPriority,
  ): Promise<void> {
    const existing = this.running.get(page.id);
    if (existing) return existing;
    const task = (async () => {
      try {
        await this.views.publish(page.ownerId, page.id, 'background', priority);
        this.failures.delete(page.id);
        this.requiredRefresh.delete(page.id);
        this.dueAt.set(page.id, Date.now() + this.interval(page));
      } catch (error) {
        const failures = (this.failures.get(page.id) ?? 0) + 1;
        this.failures.set(page.id, failures);
        const retry =
          error instanceof GoogleQuotaException
            ? error.retryAfterMs
            : Math.max(
                this.interval(page),
                Math.min(
                  this.interval(page) * 2 ** Math.min(failures, 4),
                  300_000,
                ),
              );
        this.dueAt.set(
          page.id,
          Date.now() + retry + Math.floor(Math.random() * 500),
        );
        this.logger.warn(`Đồng bộ trang ${page.id} thất bại; sẽ thử lại sau.`);
      } finally {
        this.running.delete(page.id);
      }
    })();
    this.running.set(page.id, task);
    return task;
  }

  private interval(page: Pick<View, 'refreshIntervalSeconds'>): number {
    const minimum = this.numberSetting(
      'SHEET2WEB_MIN_SYNC_SECONDS',
      60,
      30,
      3600,
    );
    const fallback = this.numberSetting(
      'SHEET2WEB_DEFAULT_SYNC_SECONDS',
      60,
      minimum,
      86400,
    );
    const requested = Number(page.refreshIntervalSeconds);
    return (
      Math.max(
        minimum,
        Number.isFinite(requested) && requested > 0 ? requested : fallback,
      ) * 1000
    );
  }

  private numberSetting(
    name: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ): number {
    const value = Number(this.config.get<string | number>(name));
    return Number.isInteger(value) && value >= minimum && value <= maximum
      ? value
      : fallback;
  }
}
