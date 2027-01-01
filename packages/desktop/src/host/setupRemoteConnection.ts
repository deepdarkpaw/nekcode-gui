import { ZCODE_VERSION, type RemoteTarget } from "@zcode/shared";
import type {
  ConnectOptions,
  IRemoteBackend,
  RemoteConnection,
  RemoteRuntimeNetworkOptions,
} from "@zcode/server/remote";

/** Create one physical transport; the enclosing window entry owns retry and replacement. */
export async function setupRemoteConnection(
  target: RemoteTarget,
  remoteAssets: Pick<ConnectOptions, "bundledRemoteAssetsDir">,
  remoteRuntimeNetwork: RemoteRuntimeNetworkOptions | undefined,
  onDidRemoteClose: (exitCode: number) => void,
  signal?: AbortSignal,
  sshLease?: ConnectOptions["sshLease"],
): Promise<RemoteConnection & { backend: IRemoteBackend }> {
  const { createRemoteBackend, connectRemote, pickRemoteRuntimeEnv } =
    await import("@zcode/server/remote");
  const backend = await createRemoteBackend(target);
  const connection = await connectRemote(backend, {
    ...remoteAssets,
    remoteRuntimeNetwork,
    signal,
    sshLease,
    appVersion: ZCODE_VERSION,
    remoteRuntimeEnv: pickRemoteRuntimeEnv(process.env),
    onDidRemoteClose: ({ code }) => onDidRemoteClose(code),
  });
  return { ...connection, backend };
}
