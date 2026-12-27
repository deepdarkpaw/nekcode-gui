/* eslint-disable max-lines -- 远程连接向导的状态编排暂集中在同一组件，后续有独立拆分计划。 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  createUuid,
  matchSavedRemoteHost,
  type RemoteTarget,
  type RemoteWorkspaceSessionEntry,
} from "@zcode/shared";
import type { NekConfigTargetInfo } from "@zcode/shared/nek-protocol";
import {
  TID_SSH_CONNECT_TRIGGER,
  TID_SSH_DIALOG,
  TID_SSH_ERROR,
  TID_SSH_SUCCESS,
} from "@zcode/shared";
import { AlertTriangleIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/dialog.js";
import { useCancelPendingRemoteConnection } from "@/hooks/useCancelPendingRemoteConnection.js";
import { useConfirmDialog } from "@/hooks/useConfirmDialog.js";
import { useRemoteConnectionForm } from "@/hooks/useRemoteConnectionForm.js";
import { useRemoteConnectionLogs } from "@/hooks/useRemoteConnectionLogs.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { getErrorMessage } from "@/lib/errorMessage.js";
import {
  buildRemoteTarget,
  getRemoteWizardStepCopy,
  withDefaultRemoteResourcePackages,
} from "@/lib/remoteConnectionWizard.js";
import {
  getRemoteConnectionCompletionDialogState,
  getRemoteConnectionDirectoryFailureState,
  isRemoteConnectionFlowActive,
  shouldResetRemoteConnectionOnOpen,
} from "@/lib/remoteConnectionDialogState.js";
import { logger } from "@/logger.js";
import {
  RemoteHostPicker,
  savedHostChoice,
  type HostChoice,
} from "@/remote-connection/RemoteHostPicker.js";
import { useNekHostApi } from "@/settings/nek/api/NekSettingsContext.js";
import { useBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import {
  createRemoteTargetFromSnapshot,
  formatRemoteWorkspaceTargetSubtitle,
  readRemoteWorkspaceCredentials,
} from "@/lib/remoteWorkspaceHistory.js";

type ConnectIntent =
  | { source: "existing"; choice: HostChoice }
  | { source: "new"; target: RemoteTarget };

type RemoteNekIssue = {
  connectionId: string;
  hostLabel: string;
  core: NekConfigTargetInfo["nek"];
};

import {
  RemoteConnectionConnectingStep,
  RemoteConnectionDirectoryStep,
  RemoteConnectionKindStep,
  RemoteConnectionSettingsStep,
} from "@/RemoteConnectionDialogContent.js";
import {
  RemoteConnectionWizardHeader,
  RemoteConnectionWizardSidebar,
  type RemoteWizardStep,
} from "@/RemoteConnectionWizardChrome.js";
import { useRemoteWorkspaceSessionStore } from "@/store/remoteWorkspaceSessionStore.js";
import type { VariantProps } from "class-variance-authority";

interface RemoteConnectionDialogProps {
  onConnect: (options: RemoteTarget, requestId?: string) => Promise<string>;
  onSelectProject: (sessionId: string, path: string, localWorkspacePath?: string) => Promise<void>;
  onCancelSession: (sessionId: string) => Promise<void>;
  localWorkspacePath?: string;
  trigger?: ReactNode;
  triggerVariant?: VariantProps<typeof buttonVariants>["variant"];
  triggerSize?: VariantProps<typeof buttonVariants>["size"];
  triggerClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTriggerWhenClosed?: boolean;
  isWindowsDesktop?: boolean;
  remoteWorkspaceSessions?: RemoteWorkspaceSessionEntry[];
  onFlowActiveChange?: (active: boolean) => void;
  onFlowRequestIdChange?: (requestId: string | null) => void;
  preferredKind?: RemoteTarget["kind"];
  preferredWslDistro?: string;
}

export function RemoteConnectionDialog({
  onConnect,
  onSelectProject,
  onCancelSession,
  localWorkspacePath,
  trigger,
  triggerVariant = "outline",
  triggerSize = "sm",
  triggerClassName,
  open: controlledOpen,
  onOpenChange,
  hideTriggerWhenClosed = false,
  isWindowsDesktop = false,
  remoteWorkspaceSessions = [],
  onFlowActiveChange,
  onFlowRequestIdChange,
  preferredKind,
  preferredWslDistro,
}: RemoteConnectionDialogProps) {
  const { intl } = useZCodeIntl();
  const confirmDialog = useConfirmDialog();
  const cancelPendingRemoteConnection = useCancelPendingRemoteConnection();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [validationMessage, setValidationMessage] = useState("");
  const [currentStep, setCurrentStep] = useState<RemoteWizardStep>("hosts");
  const hostApi = useNekHostApi();
  const { credentialService } = useBaseWorkspaceServices();
  const activeRequest = useRef<string | null>(null);
  useEffect(
    () => () => {
      activeRequest.current = null;
    },
    [],
  );
  const [connectedSessionId, setConnectedSessionId] = useState<string | null>(null);
  const [connectingRequestId, setConnectingRequestId] = useState<string | null>(null);
  const [intent, setIntent] = useState<ConnectIntent | null>(null);
  const [remoteNekIssue, setRemoteNekIssue] = useState<RemoteNekIssue | null>(null);
  const [remoteNekOperation, setRemoteNekOperation] = useState<"installing" | "probing" | null>(
    null,
  );
  const [remoteNekError, setRemoteNekError] = useState<string | null>(null);
  const [selectingDirectory, setSelectingDirectory] = useState(false);
  const selectingDirectoryRef = useRef(false);
  const { connectionLogs, resetConnectionLogs, appendConnectionLog } =
    useRemoteConnectionLogs(connectingRequestId);
  const open = controlledOpen ?? uncontrolledOpen;
  const {
    kind,
    host,
    port,
    username,
    sshAuthMethod,
    password,
    privateKeyPath,
    privateKeyPassphrase,
    wslDistro,
    wslUser,
    dockerContainer,
    manualDockerContainer,
    sshConfigAliases,
    sshConfigAliasesLoading,
    sshConfigAliasesError,
    selectedSshConfigAlias,
    dockerAvailable,
    wslDistros,
    dockerContainers,
    availableKinds,
    setKind,
    setHost,
    setPort,
    setUsername,
    setSshAuthMethod,
    setPassword,
    setPrivateKeyPath,
    setPrivateKeyPassphrase,
    setWslDistro,
    setWslUser,
    setDockerContainer,
    setManualDockerContainer,
    refreshDockerContainers,
    applySshConfigAlias,
    clearSelectedSshConfigAlias,
    currentRuntimeOptionsLoading,
    currentRuntimeOptionsError,
  } = useRemoteConnectionForm({
    open: open && (currentStep === "hosts" || currentStep === "kind" || currentStep === "settings"),
    browsingHosts: currentStep === "hosts",
    isWindowsDesktop,
    preferredKind,
    preferredWslDistro,
  });
  const directoryBrowserServices = useRemoteWorkspaceSessionStore((state) =>
    connectedSessionId ? (state.sessionsById[connectedSessionId]?.services ?? null) : null,
  );
  const flowSnapshot = useMemo(
    () => ({
      currentStep,
      loading,
      connectedSessionId,
    }),
    [connectedSessionId, currentStep, loading],
  );
  const flowActive = isRemoteConnectionFlowActive(flowSnapshot);

  useEffect(() => {
    onFlowActiveChange?.(flowActive);
  }, [flowActive, onFlowActiveChange]);

  const updateConnectingRequestId = useCallback(
    (requestId: string | null) => {
      setConnectingRequestId(requestId);
      onFlowRequestIdChange?.(requestId);
    },
    [onFlowRequestIdChange],
  );

  const applyOpenState = (nextOpen: boolean) => {
    onOpenChange?.(nextOpen);
    if (controlledOpen === undefined) {
      setUncontrolledOpen(nextOpen);
    }
  };

  const resetFeedback = () => {
    setError("");
    setValidationMessage("");
  };

  const resetDirectorySelectionState = useCallback(() => {
    selectingDirectoryRef.current = false;
    setSelectingDirectory(false);
  }, []);

  const handleCancelSession = useCallback(
    async (sessionId: string) => {
      try {
        await onCancelSession(sessionId);
      } catch (sessionError) {
        logger.warn("[SSHDialog] 释放未确认的远程 session 失败:", {
          sessionId,
          error: sessionError,
        });
      }
    },
    [onCancelSession],
  );

  const probeRemoteNek = useCallback(
    async (connectionId: string, hostLabel: string, advanceToDirectory: boolean) => {
      setRemoteNekOperation("probing");
      setRemoteNekError(null);
      try {
        const result = await hostApi.testHost(connectionId);
        if (result.ok && (!result.nekCore || result.nekCore.state === "ready")) {
          setRemoteNekIssue(null);
          if (advanceToDirectory) setCurrentStep("directory");
          return true;
        }
        const core =
          result.nekCore ??
          ({
            state: "failed",
            message: result.ok
              ? intl.formatMessage({ id: "remote.nek.runtime.probeNotReady" })
              : result.message,
          } satisfies NekConfigTargetInfo["nek"]);
        setRemoteNekIssue({ connectionId, hostLabel, core });
        return false;
      } catch (cause) {
        const message = getErrorMessage(cause);
        setRemoteNekError(message);
        setRemoteNekIssue({
          connectionId,
          hostLabel,
          core: { state: "failed", message },
        });
        return false;
      } finally {
        setRemoteNekOperation(null);
      }
    },
    [hostApi, intl],
  );

  const closeDialog = useCallback(
    (options?: { preserveSession?: boolean }) => {
      activeRequest.current = null;
      const sessionId = connectedSessionId;
      if (!options?.preserveSession && sessionId) {
        void handleCancelSession(sessionId);
      } else if (!options?.preserveSession && loading && currentStep === "connecting") {
        // 连接过程里 sessionId 尚未返回时，关闭弹窗会只重置 UI；这里补上显式取消，确保后台下载同步停止。
        void cancelPendingRemoteConnection(connectingRequestId ?? undefined);
      }
      if (!options?.preserveSession && remoteNekOperation === "installing" && remoteNekIssue) {
        void hostApi.cancelInstall(remoteNekIssue.connectionId);
      }
      resetFeedback();
      setLoading(false);
      setRemoteNekIssue(null);
      setRemoteNekOperation(null);
      setRemoteNekError(null);
      resetDirectorySelectionState();
      resetConnectionLogs();
      setCurrentStep("hosts");
      setConnectedSessionId(null);
      setIntent(null);
      updateConnectingRequestId(null);
      applyOpenState(false);
    },
    [
      cancelPendingRemoteConnection,
      connectedSessionId,
      connectingRequestId,
      currentStep,
      handleCancelSession,
      hostApi,
      loading,
      remoteNekIssue,
      remoteNekOperation,
      resetDirectorySelectionState,
      updateConnectingRequestId,
    ],
  );

  const confirmRemoteFlowDiscard = useCallback(async () => {
    if (currentStep === "connecting" && loading) {
      return confirmDialog({
        title: intl.formatMessage({ id: "remote.connectingConfirmTitle" }),
        description: intl.formatMessage({
          id: "remote.connectingConfirmDescription",
        }),
        confirmLabel: intl.formatMessage({ id: "remote.stopConnecting" }),
        cancelLabel: intl.formatMessage({ id: "common.cancel" }),
      });
    }
    if (!connectedSessionId) {
      return true;
    }
    return confirmDialog({
      title: intl.formatMessage({ id: "remote.connectedConfirmTitle" }),
      description: intl.formatMessage({
        id: "remote.connectedConfirmDescription",
      }),
      confirmLabel: intl.formatMessage({ id: "remote.leaveConnectedSession" }),
      cancelLabel: intl.formatMessage({ id: "common.cancel" }),
    });
  }, [confirmDialog, connectedSessionId, currentStep, intl, loading]);

  const handleCloseRequest = useCallback(async () => {
    if (selectingDirectoryRef.current) return;
    const confirmed = await confirmRemoteFlowDiscard();
    if (!confirmed) {
      return;
    }
    closeDialog();
  }, [closeDialog, confirmRemoteFlowDiscard]);

  const installRemoteNek = useCallback(async () => {
    const issue = remoteNekIssue;
    if (!issue || remoteNekOperation) return;
    setRemoteNekOperation("installing");
    setRemoteNekError(null);
    appendConnectionLog(
      "info",
      `nek: ${intl.formatMessage({ id: "remote.nek.runtime.installStarted" })}`,
    );
    try {
      const result = await hostApi.installNek(issue.connectionId, { channel: "stable" }, (line) =>
        appendConnectionLog("info", `nek: ${line}`),
      );
      if (!result.ok) {
        setRemoteNekError(result.message);
        if (result.cancelled) {
          appendConnectionLog(
            "warn",
            intl.formatMessage({ id: "remote.nek.runtime.installCancelled" }),
          );
        } else {
          appendConnectionLog("error", result.message);
        }
        return;
      }
      appendConnectionLog(
        "success",
        intl.formatMessage(
          { id: "remote.nek.runtime.installFinished" },
          { version: result.version },
        ),
      );
      await probeRemoteNek(issue.connectionId, issue.hostLabel, true);
    } catch (cause) {
      const message = getErrorMessage(cause);
      setRemoteNekError(message);
      appendConnectionLog("error", message);
    } finally {
      setRemoteNekOperation(null);
    }
  }, [appendConnectionLog, hostApi, intl, probeRemoteNek, remoteNekIssue, remoteNekOperation]);

  const cancelRemoteNek = useCallback(async () => {
    if (!remoteNekIssue) return;
    try {
      await hostApi.cancelInstall(remoteNekIssue.connectionId);
      appendConnectionLog(
        "warn",
        intl.formatMessage({ id: "remote.nek.runtime.installCancelRequested" }),
      );
    } catch (cause) {
      setRemoteNekError(getErrorMessage(cause));
    }
  }, [appendConnectionLog, hostApi, intl, remoteNekIssue]);

  const startRemoteConnection = async (input: ConnectIntent) => {
    if (activeRequest.current !== null) return;
    const requestId = createUuid();
    activeRequest.current = requestId;
    setIntent(input);
    setLoading(true);
    updateConnectingRequestId(requestId);
    resetFeedback();
    resetConnectionLogs();
    setRemoteNekIssue(null);
    setRemoteNekOperation(null);
    setRemoteNekError(null);
    setCurrentStep("connecting");

    try {
      let choice: HostChoice;
      let savedHostId: string | undefined;
      let savedHostLabel: string | undefined;
      if (input.source === "new") {
        const target = input.target;
        const alias =
          (target.kind === "ssh" && target.sshConfigAlias) ||
          formatRemoteWorkspaceTargetSubtitle(target);
        const saved = await hostApi.saveHost({ alias, target });
        choice = savedHostChoice(saved);
        savedHostId = saved.connectionId;
        savedHostLabel = saved.alias;
        if (activeRequest.current !== requestId) return;
        // Retries reuse the newly saved profile, not the password form or a second save.
        setIntent({ source: "existing", choice });
      } else {
        choice = input.choice;
      }
      const target = choice.history
        ? createRemoteTargetFromSnapshot(
            choice.history,
            await readRemoteWorkspaceCredentials(choice.history, credentialService.load),
          )
        : choice.target;
      if (!savedHostId && target.kind === "ssh" && target.savedHostId) {
        savedHostId = target.savedHostId;
        savedHostLabel = choice.label;
      }
      if (!savedHostId) {
        // Recent workspace history may not carry a saved id. Match it against the explicit
        // profiles when the host API can prove the destination; otherwise skip the optional probe.
        try {
          const savedHosts = await hostApi.listHosts();
          const matched = matchSavedRemoteHost(target, savedHosts);
          if (matched) {
            savedHostId = matched.connectionId;
            savedHostLabel = matched.alias;
          }
        } catch (cause) {
          appendConnectionLog("warn", getErrorMessage(cause));
        }
      }
      if (activeRequest.current !== requestId) return;
      const sessionId = await onConnect(withDefaultRemoteResourcePackages(target), requestId);
      if (activeRequest.current !== requestId) {
        await handleCancelSession(sessionId);
        return;
      }
      const completionState = getRemoteConnectionCompletionDialogState("success");
      setConnectedSessionId(sessionId);
      applyOpenState(completionState.open);
      if (savedHostId) {
        const nekReady = await probeRemoteNek(savedHostId, savedHostLabel ?? choice.label, false);
        if (activeRequest.current !== requestId) {
          await handleCancelSession(sessionId);
          return;
        }
        if (!nekReady) {
          setCurrentStep("connecting");
          return;
        }
      }
      setCurrentStep(completionState.step);
    } catch (connectError) {
      if (activeRequest.current !== requestId) return;
      const completionState = getRemoteConnectionCompletionDialogState("error");
      const errorMessage = getErrorMessage(connectError);
      setError(errorMessage);
      setCurrentStep(completionState.step);
      applyOpenState(completionState.open);
    } finally {
      if (activeRequest.current === requestId) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  };

  const handleConnect = async () => {
    if (loading) {
      // React 还没来得及把按钮置 disabled 时，快速重复点击会启动多个 SSH host process。
      // 这里在事件入口再做一次并发保护，避免同一个 dialog 产生多条部署流并把上传进度混在一起。
      return;
    }

    const { target: nextTarget, errorMessage } = buildRemoteTarget(intl, {
      kind,
      host,
      port,
      username,
      sshAuthMethod,
      password,
      privateKeyPath,
      privateKeyPassphrase,
      selectedSshConfigAlias,
      wslDistro,
      wslUser,
      dockerContainer,
      manualDockerContainer,
    });
    if (!nextTarget) {
      // 必填项缺失属于表单校验，不应该和真实连接失败共用 destructive 错误样式。
      // 这里单独落到 settings 步骤内的 warning 提示，用户能更快理解是“缺少输入”而不是“连接出错”。
      setValidationMessage(errorMessage ?? "Connection failed");
      return;
    }

    await startRemoteConnection({ source: "new", target: nextTarget });
  };

  const handleBackToConnection = useCallback(async () => {
    if (!connectedSessionId) {
      return;
    }

    resetFeedback();
    try {
      if (remoteNekOperation === "installing" && remoteNekIssue) {
        await hostApi.cancelInstall(remoteNekIssue.connectionId);
      }
      await onCancelSession(connectedSessionId);
      setLoading(false);
      setConnectedSessionId(null);
      setRemoteNekIssue(null);
      setRemoteNekOperation(null);
      setRemoteNekError(null);
      updateConnectingRequestId(null);
      resetConnectionLogs();
      setCurrentStep("hosts");
      setIntent(null);
    } catch (sessionError) {
      setError(getErrorMessage(sessionError));
    }
  }, [
    connectedSessionId,
    hostApi,
    onCancelSession,
    remoteNekIssue,
    remoteNekOperation,
    updateConnectingRequestId,
  ]);

  const handleSelectDirectory = useCallback(
    async (path: string) => {
      if (!connectedSessionId || selectingDirectoryRef.current) {
        return;
      }

      // 选中远程目录后还要做 realpath、provider 同步、session 持久化和任务列表刷新。
      // 这些异步步骤之前没有独立的提交中状态，用户会看到按钮无响应；这里在入口设置状态并用 ref 防重复提交。
      selectingDirectoryRef.current = true;
      setSelectingDirectory(true);
      resetFeedback();
      try {
        await onSelectProject(connectedSessionId, path, localWorkspacePath);
        resetConnectionLogs();
        setCurrentStep("hosts");
        setConnectedSessionId(null);
        setRemoteNekIssue(null);
        setRemoteNekOperation(null);
        setRemoteNekError(null);
        setIntent(null);
        updateConnectingRequestId(null);
        applyOpenState(false);
      } catch (selectionError) {
        const failureState = getRemoteConnectionDirectoryFailureState({
          connectedSessionId,
          // 事件处理器只在失败时读取一次最新 snapshot，避免为了回调判断新增重复 Zustand 订阅。
          sessionStillRegistered: Boolean(
            useRemoteWorkspaceSessionStore.getState().sessionsById[connectedSessionId],
          ),
        });
        if (!failureState.connectedSessionId) {
          setConnectedSessionId(null);
          setCurrentStep(failureState.step);
          updateConnectingRequestId(null);
        }
        setError(getErrorMessage(selectionError));
      } finally {
        resetDirectorySelectionState();
      }
    },
    [
      connectedSessionId,
      localWorkspacePath,
      onSelectProject,
      resetDirectorySelectionState,
      updateConnectingRequestId,
    ],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      if (shouldResetRemoteConnectionOnOpen(flowSnapshot)) {
        resetFeedback();
        resetConnectionLogs();
        setCurrentStep("hosts");
        setIntent(null);
      }
      applyOpenState(true);
      return;
    }

    void handleCloseRequest();
  };

  const knownHost = intent?.source === "existing" ? intent.choice : undefined;
  const stepCopy = getRemoteWizardStepCopy(intl, currentStep, knownHost?.target.kind ?? kind);
  const configuring = currentStep === "settings" || currentStep === "kind";

  return (
    <>
      {!hideTriggerWhenClosed ? (
        <Button
          type="button"
          variant={triggerVariant}
          size={triggerSize}
          onClick={() => {
            if (shouldResetRemoteConnectionOnOpen(flowSnapshot)) {
              resetFeedback();
              resetConnectionLogs();
              setCurrentStep("hosts");
              setIntent(null);
            }
            applyOpenState(true);
          }}
          data-testid={TID_SSH_CONNECT_TRIGGER}
          className={triggerClassName}
        >
          {trigger ?? intl.formatMessage({ id: "remote.trigger" })}
        </Button>
      ) : null}
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          showCloseButton={false}
          className={
            currentStep === "hosts"
              ? "h-[min(26rem,calc(100dvh-2rem))] w-full max-w-lg overflow-hidden rounded-2xl p-0"
              : "h-[calc(100dvh-1rem)] max-h-168 w-[calc(100vw-1rem)] max-w-4xl overflow-hidden rounded-2xl p-0 md:h-[calc(100vh-6rem)]"
          }
        >
          <div
            data-testid={TID_SSH_DIALOG}
            className="flex h-full min-h-0 flex-col overflow-hidden md:flex-row"
          >
            {configuring && <RemoteConnectionWizardSidebar currentStep={currentStep} />}

            <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-4 sm:gap-4 sm:p-6">
              <DialogHeader className="space-y-2">
                <RemoteConnectionWizardHeader
                  title={stepCopy.title}
                  description={
                    knownHost
                      ? `${knownHost.label} · ${stepCopy.description}`
                      : stepCopy.description
                  }
                  onMinimize={
                    flowActive
                      ? () => {
                          // 连接慢时用户只能关闭弹窗，关闭会取消 pending 连接并丢失当前步骤。
                          // 这里把“收起”明确拆成仅隐藏 dialog，不重置状态、不取消后台连接，后续入口可恢复到当前步骤。
                          applyOpenState(false);
                        }
                      : undefined
                  }
                  onClose={() => {
                    // 关闭和收起的语义不同。关闭仍走确认和取消逻辑，避免已连接但未选目录的 session 泄漏。
                    void handleCloseRequest();
                  }}
                />
              </DialogHeader>

              {error && currentStep !== "connecting" ? (
                <div
                  data-testid={TID_SSH_ERROR}
                  // 远程连接的错误提示以前直接拼接颜色 token，和全局状态反馈样式不一致。
                  // 这里统一改成 destructive 语义色对，避免 SSH/Docker 两种模式出现不同的错误视觉。
                  className="flex items-start gap-3 rounded-xl bg-destructive px-4 py-3 text-ui-base text-destructive-foreground"
                >
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                  {error}
                </div>
              ) : null}

              <div className="w-full min-h-0 flex-1">
                {currentStep === "hosts" && open && (
                  <RemoteHostPicker
                    history={remoteWorkspaceSessions}
                    aliases={sshConfigAliases}
                    aliasError={sshConfigAliasesError}
                    loadingAliases={sshConfigAliasesLoading}
                    windows={isWindowsDesktop}
                    onChoose={(choice) =>
                      void startRemoteConnection({ source: "existing", choice })
                    }
                    onNew={() => {
                      resetFeedback();
                      setIntent(null);
                      setCurrentStep("kind");
                    }}
                  />
                )}
                {currentStep === "kind" ? (
                  <RemoteConnectionKindStep
                    kind={kind}
                    availableKinds={availableKinds}
                    onKindChange={setKind}
                    onCancel={() => setCurrentStep("hosts")}
                    onNext={() => {
                      resetFeedback();
                      setCurrentStep("settings");
                    }}
                  />
                ) : null}

                {currentStep === "settings" ? (
                  <RemoteConnectionSettingsStep
                    kind={kind}
                    host={host}
                    port={port}
                    username={username}
                    sshAuthMethod={sshAuthMethod}
                    password={password}
                    privateKeyPath={privateKeyPath}
                    privateKeyPassphrase={privateKeyPassphrase}
                    wslDistro={wslDistro}
                    wslUser={wslUser}
                    wslDistros={wslDistros}
                    dockerContainer={dockerContainer}
                    manualDockerContainer={manualDockerContainer}
                    dockerContainers={dockerContainers}
                    dockerAvailable={dockerAvailable}
                    sshConfigAliases={sshConfigAliases}
                    sshConfigAliasesLoading={sshConfigAliasesLoading}
                    sshConfigAliasesError={sshConfigAliasesError}
                    selectedSshConfigAlias={selectedSshConfigAlias}
                    currentRuntimeOptionsLoading={currentRuntimeOptionsLoading}
                    currentRuntimeOptionsError={currentRuntimeOptionsError}
                    remoteWorkspaceSessions={remoteWorkspaceSessions}
                    validationMessage={validationMessage}
                    loading={loading}
                    onBack={() => {
                      resetFeedback();
                      setCurrentStep("kind");
                    }}
                    onHostChange={setHost}
                    onPortChange={setPort}
                    onUsernameChange={setUsername}
                    onSshAuthMethodChange={setSshAuthMethod}
                    onPasswordChange={setPassword}
                    onPrivateKeyPathChange={setPrivateKeyPath}
                    onPrivateKeyPassphraseChange={setPrivateKeyPassphrase}
                    onWslDistroChange={setWslDistro}
                    onWslUserChange={setWslUser}
                    onDockerContainerChange={setDockerContainer}
                    onManualDockerContainerChange={setManualDockerContainer}
                    onDockerContainersRefresh={refreshDockerContainers}
                    onApplySshConfigAlias={applySshConfigAlias}
                    onClearSelectedSshConfigAlias={clearSelectedSshConfigAlias}
                    onConnect={() => {
                      void handleConnect();
                    }}
                  />
                ) : null}

                {currentStep === "connecting" ? (
                  <RemoteConnectionConnectingStep
                    logs={connectionLogs}
                    errorMessage={error}
                    loading={loading}
                    remoteNek={remoteNekIssue?.core}
                    remoteNekHost={remoteNekIssue?.hostLabel}
                    remoteNekOperation={remoteNekOperation}
                    remoteNekError={remoteNekError}
                    onInstallRemoteNek={() => void installRemoteNek()}
                    onCancelRemoteNek={() => void cancelRemoteNek()}
                    onProbeRemoteNek={() => {
                      if (remoteNekIssue) {
                        void probeRemoteNek(
                          remoteNekIssue.connectionId,
                          remoteNekIssue.hostLabel,
                          true,
                        );
                      }
                    }}
                    onBack={() => {
                      void (async () => {
                        const confirmed = await confirmRemoteFlowDiscard();
                        if (!confirmed) {
                          return;
                        }

                        activeRequest.current = null;
                        if (connectedSessionId) {
                          await handleBackToConnection();
                          return;
                        }
                        if (loading) {
                          await cancelPendingRemoteConnection(connectingRequestId ?? undefined);
                          setLoading(false);
                        }
                        resetFeedback();
                        setRemoteNekIssue(null);
                        setRemoteNekOperation(null);
                        setRemoteNekError(null);
                        updateConnectingRequestId(null);
                        setCurrentStep(intent?.source === "new" ? "settings" : "hosts");
                        setIntent(null);
                      })();
                    }}
                    onRetry={() => {
                      if (remoteNekIssue) {
                        void probeRemoteNek(
                          remoteNekIssue.connectionId,
                          remoteNekIssue.hostLabel,
                          true,
                        );
                      } else if (intent) {
                        void startRemoteConnection(intent);
                      }
                    }}
                  />
                ) : null}

                {currentStep === "directory" ? (
                  <div data-testid={TID_SSH_SUCCESS} className="h-full">
                    <RemoteConnectionDirectoryStep
                      services={directoryBrowserServices}
                      selecting={selectingDirectory}
                      onSelect={(path) => {
                        void handleSelectDirectory(path);
                      }}
                      onBack={() => {
                        void (async () => {
                          const confirmed = await confirmRemoteFlowDiscard();
                          if (!confirmed) {
                            return;
                          }

                          await handleBackToConnection();
                        })();
                      }}
                      onCancel={() => {
                        void handleCloseRequest();
                      }}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export const SSHDialog = RemoteConnectionDialog;
