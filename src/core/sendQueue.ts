import type { Platform } from "./types.js";

interface Job {
  action(): Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

interface Lane {
  jobs: Job[];
  credits: number;
  refill: NodeJS.Timeout;
}

// 플랫폼마다 처음 두 건은 즉시 허용하고 이후 1.5초마다 전송 기회를 하나씩 복구한다.
export class SendQueue {
  private readonly lanes = new Map<Platform, Lane>();

  send(platform: Platform, action: () => Promise<void>): Promise<void> {
    let lane = this.lanes.get(platform);
    if (!lane) {
      const refill = setInterval(() => {
        const current = this.lanes.get(platform);
        if (!current) return;
        const job = current.jobs.shift();
        if (job) this.run(job);
        else if (++current.credits === 2) this.clear(platform);
      }, 1500);
      lane = { jobs: [], credits: 2, refill };
      this.lanes.set(platform, lane);
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const job = { action, resolve, reject };
    if (lane.credits > 0) {
      lane.credits--;
      this.run(job);
    } else if (lane.jobs.length < 10) lane.jobs.push(job);
    else reject(new Error("채팅 전송 대기열이 가득 찼습니다."));
    return promise;
  }

  private run(job: Job): void {
    try { job.action().then(job.resolve, job.reject); }
    catch (error) { job.reject(error); }
  }

  clear(platform: Platform): void {
    const lane = this.lanes.get(platform);
    if (!lane) return;
    clearInterval(lane.refill);
    this.lanes.delete(platform);
    for (const job of lane.jobs) job.reject(new Error("연결 해제로 전송을 취소했습니다."));
  }
}
