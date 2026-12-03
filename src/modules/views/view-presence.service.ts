import { Injectable, ServiceUnavailableException } from '@nestjs/common';

@Injectable()
export class ViewPresenceService {
  private readonly views = new Map<string, Map<string, number>>();
  private readonly ttlMs = 90_000;
  private total = 0;
  private lastCleanup = 0;

  touch(viewId: string, session: string, active: boolean) {
    this.prune();
    const sessions = this.views.get(viewId) ?? new Map<string, number>();
    const before = sessions.size;
    if (active) {
      if (
        !sessions.has(session) &&
        (sessions.size >= 5000 || this.total >= 50000)
      )
        throw new ServiceUnavailableException(
          'Chưa thể cập nhật số người xem.',
        );
      if (!sessions.has(session)) this.total++;
      sessions.set(session, Date.now() + this.ttlMs);
      this.views.set(viewId, sessions);
    } else {
      if (sessions.delete(session)) this.total--;
      if (!sessions.size) this.views.delete(viewId);
    }
    return { viewerCount: sessions.size, firstViewer: active && before === 0 };
  }

  hasViewers(viewId: string): boolean {
    this.prune();
    return Boolean(this.views.get(viewId)?.size);
  }

  private prune() {
    const now = Date.now();
    if (now - this.lastCleanup < 1000) return;
    this.lastCleanup = now;
    for (const [viewId, sessions] of this.views) {
      for (const [session, until] of sessions)
        if (until <= now) {
          sessions.delete(session);
          this.total--;
        }
      if (!sessions.size) this.views.delete(viewId);
    }
  }
}
