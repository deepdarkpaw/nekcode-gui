export interface HelloMessage {
  type: "zcode-hello";
  version: string;
  platform: string;
  arch: string;
  pid: number;
}

export interface HelloAckMessage {
  type: "zcode-hello-ack";
  version: string;
  clientId: string;
  /** SSH only. Opts into transport keepalives; never derived from a host, workspace or PID. */
  sshLease?: { id: string; previousId?: string };
}
