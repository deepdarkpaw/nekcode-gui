import type { ConversationOpenTiming } from "@zcode/shared/zcode-protocol-v4";
import type { NekHistoryMetadata } from "@zcode/shared/nek-protocol";
import type { ProjectableHistoryPage } from "../projection/nekHistoryProjection.js";
import { nekLockLabel } from "./nekAgentServiceWiring.js";
import { NekHistoryServiceBase } from "./nekHistoryService.js";
import { measureNekOpenRequest, nekOpenDurationMs } from "./nekSessionOpenTiming.js";
import { prepareHistoryPage } from "./nekHistoryAnchors.js";
import {
  historyResult,
  requireHistoryPages,
  HISTORY_RPC_MAX_BYTES,
  HISTORY_PAGE_MAX_BYTES,
  NekHistoryPageTooLargeError,
} from "./nekHistoryRpc.js";
import type { NekResumeInput, NekSessionRecord, NekSessionResult } from "./types.js";

const MAX_RESUME_FLIGHTS = 128;

/** Service-owned resume state machine; inherited records, pool and projectors remain one owner. */
export abstract class NekAgentSessionResumeBase extends NekHistoryServiceBase {
  private readonly resumeFlights = new Map<string, Promise<NekSessionResult>>();

  /** Renew a readonly projection in place: all existing subscribers keep their listener. */
  private openLockedHistory(
    snapshot: NekHistoryMetadata,
    page: ProjectableHistoryPage,
    input: NekResumeInput,
  ): NekSessionResult {
    const issuer = this.pool.control;
    if (!issuer) throw new Error("readonly history control retired during load; retry");
    const path = snapshot.session.path;
    const existing = this.byPath.get(path);
    const record: NekSessionRecord = existing ?? {
      key: path,
      path,
      sessionId: snapshot.session.id,
      cwd: input.cwd ?? snapshot.session.cwd,
      workspaceIdentity: input.workspaceIdentity?.trim() || undefined,
      phase: "locked",
      readonly: true,
      closing: false,
    };
    const holder = snapshot.lockedBy;
    record.projector ??= this.createProjector(record);
    if (existing && record.readonlyIssuer?.deref() !== issuer)
      record.projector.resetHistoryProcessSeeds();
    Object.assign(record, {
      readonly: true,
      readonlyIssuer: new WeakRef(issuer),
      phase: "locked",
      lockedBy: nekLockLabel(holder),
      lockHolder: holder,
      historyMetadata: snapshot,
    });
    record.projector.loadHistory({
      page,
      metadata: snapshot,
      readOnly: { reason: "locked", ...(holder ? { holder } : {}) },
    });
    if (!existing) this.createRecord(record);
    return this.result(record);
  }

  /** 同一文件共享一次恢复；失败移除 flight，允许显式重试。 */
  async resumeSession(input: NekResumeInput): Promise<NekSessionResult> {
    this.assertAlive();
    const pending = this.resumeFlights.get(input.sessionPath);
    if (pending) return await pending;
    if (this.resumeFlights.size >= MAX_RESUME_FLIGHTS)
      throw new Error(`nek session resume limit exceeded (${MAX_RESUME_FLIGHTS})`);
    const flight = this.resumeSessionOnce(input);
    this.resumeFlights.set(input.sessionPath, flight);
    try {
      return await flight;
    } finally {
      if (this.resumeFlights.get(input.sessionPath) === flight)
        this.resumeFlights.delete(input.sessionPath);
    }
  }

  /** 崩溃重连仍须由恢复流程重新检查权威锁，不能强行升级为 writable。 */
  async restartSession(sessionKey: string): Promise<NekSessionResult> {
    const record = this.requireRecord(sessionKey);
    if (!record.path) throw new Error("cannot restart a session without a session path");
    return await this.resumeSession({ sessionPath: record.path, cwd: record.cwd });
  }

  /** 原始打开错误保持可见；回收失败只记录，不替换原始失败原因。 */
  protected async reclaimQuietly(record: NekSessionRecord, message: string): Promise<void> {
    try {
      await this.pool.reclaimSession(record.key, "dispose");
    } catch (error) {
      this.logger?.warn(message, error);
    }
  }

  /**
   * 打开磁盘会话。nek 0.4.1 起 `--mode rpc` 打开会话时先中止上次进程遗留的回合
   * （已流出的回答记为 aborted、未完成的工具不重跑、排队输入丢弃），所以恢复后
   * 会话是空闲的，要用户发新消息才开始新回合；phase 只按 `get_state` 的事实设置。
   */
  private async resumeSessionOnce(input: NekResumeInput): Promise<NekSessionResult> {
    const existing = this.byPath.get(input.sessionPath);
    if (existing) await this.pool.waitForRelease(existing.key);
    if (existing?.closing) throw new Error("nek session is closing");
    if (existing?.opening) await existing.opening;
    if (existing?.process && !existing.readonly) return this.result(existing);
    const restoreStartedAt = performance.now();
    const openTiming: ConversationOpenTiming = { version: 1, sessionRuntimeState: "cold" };
    const control = await this.pool.ensureControl();
    openTiming.cliBootstrapMs = nekOpenDurationMs(restoreStartedAt);
    requireHistoryPages(control.guiInfo);
    const snapshot = historyResult(
      await measureNekOpenRequest(openTiming, () =>
        control.client.call({
          type: "read_session_metadata",
          sessionPath: input.sessionPath,
          maxBytes: HISTORY_RPC_MAX_BYTES,
        }),
      ),
    );
    this.assertAlive();
    if (existing && existing.sessionId !== snapshot.session.id)
      throw new Error("nek history session identity changed at the bound path; reopen the session");
    if (snapshot.session.locked) {
      // Fewer whole turns when the latest 20 project beyond the host window; strictly decreasing.
      for (let turnLimit = 20; ; ) {
        const page = historyResult(
          await measureNekOpenRequest(openTiming, () =>
            control.client.call({
              type: "read_history_page",
              sessionPath: input.sessionPath,
              observationCursor: snapshot.observationCursor,
              turnLimit,
              maxBytes: HISTORY_PAGE_MAX_BYTES,
            }),
          ),
        );
        this.assertAlive();
        const prepared = await prepareHistoryPage(page, (command) =>
          control.client.call({ ...command, sessionPath: input.sessionPath }),
        );
        this.assertAlive();
        try {
          if (this.pool.control !== control || existing?.closing)
            throw new Error("readonly history owner changed; retry");
          const result = this.openLockedHistory(snapshot, prepared, input);
          return {
            ...result,
            openTiming: { ...openTiming, cliSessionRestoreMs: nekOpenDurationMs(restoreStartedAt) },
          };
        } catch (error) {
          if (!(error instanceof NekHistoryPageTooLargeError)) throw error;
          turnLimit = error.nextTurnLimit;
        }
      }
    }

    const record =
      existing ??
      this.createRecord({
        key: input.sessionPath,
        sessionId: snapshot.session.id,
        path: input.sessionPath,
        cwd: input.cwd ?? snapshot.session.cwd,
        workspaceIdentity: input.workspaceIdentity?.trim() || undefined,
        phase: "idle",
        readonly: false,
        closing: false,
      });
    try {
      record.projectTrusted ??= await this.resolveProjectApproval(record.cwd);
      this.assertAlive();
      record.readonly = false;
      record.lockedBy = undefined;
      record.lockHolder = undefined;
      record.snapshot = undefined;
      await this.openProcess(record, this.processRequest(record), openTiming);
      this.assertAlive();
      return {
        ...this.result(record),
        openTiming: { ...openTiming, cliSessionRestoreMs: nekOpenDurationMs(restoreStartedAt) },
      };
    } catch (error) {
      this.detachProcess(record);
      await this.reclaimQuietly(record, "failed to reclaim a failed nek session process");
      if (!existing) this.removeRecord(record);
      else this.setPhase(record, "error");
      throw error;
    }
  }
}
