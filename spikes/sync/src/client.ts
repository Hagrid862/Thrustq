// What the test runner needs from either engine.
export type Snapshot = {
  issues: Record<string, string>; // id -> status, as the screen would show it
  everything: string; // the whole local store, searched for leaks
  pending: number;
};

export type Client = {
  setOnline(value: boolean): Promise<void>;
  setStatus(issueId: string, status: string): Promise<void>;
  sync(): Promise<void>;
  resend(): Promise<void>; // send the last uploaded batch again
  snapshot(): Promise<Snapshot>;
  close(): Promise<void>;
};
