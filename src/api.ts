import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t, tMaybe } from "./i18n";

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  username: string | null;
}

export type ServerConfig = { mode: "local" } | { mode: "remote"; url: string; fingerprint: string | null };

export interface Probe {
  fingerprint: string;
  trustedBySystem: boolean;
  status: VaultStatus;
}

export interface Project {
  id: string;
  name: string;
  created_at: number;
  rotated_at: number | null;
}

export interface SecretMeta {
  name: string;
  kind: "text" | "file";
  /** Files only. */
  filename: string | null;
  /** Files only, in bytes. */
  size: number | null;
  created_at: number;
  updated_at: number;
}

/** A file the user picked or dropped: the webview only knows its path, never its content. */
export interface PickedFile {
  path: string;
  filename: string;
  size: number;
}

export interface Grant {
  project_id: string;
  /** null: permanent. */
  expires_at: number | null;
}

/** One secret opened by an approved access request; the rest of its project stays closed. */
export interface SecretGrant {
  project_id: string;
  secret_name: string;
  expires_at: number;
}

/** Optional abilities chosen when creating an agent. */
export type AgentPermission = "keys.list";
export const AGENT_PERMISSIONS: AgentPermission[] = ["keys.list"];

export interface AgentInfo {
  id: string;
  name: string;
  projects: string[];
  /** Absent from servers that predate permissions. */
  permissions?: AgentPermission[];
  grants: Grant[];
  /** Absent from servers that predate per-secret grants. */
  secret_grants?: SecretGrant[];
  created_at: number;
  expires_at: number | null;
  revoked_at: number | null;
}

export interface CreatedAgent {
  id: string;
  token: string;
  expires_at: number | null;
}

export interface AuditEntry {
  id: number;
  at: number;
  actor: string;
  action: string;
  project_id: string | null;
  secret_name: string | null;
  allowed: boolean;
  /** Extra context, e.g. "ttl_secs=86400" on access.approve. Absent from older servers. */
  detail?: string | null;
}

/** What an approval granted. Both null from older servers, which ignore the chosen duration. */
export interface ApprovedAccess {
  granted_ttl_secs: number | null;
  /** null when the agent had permanent access to the project anyway. */
  granted_until: number | null;
}

export interface AccessRequest {
  id: string;
  agent_id: string;
  agent_name: string;
  project_id: string;
  project_name: string;
  /** The one secret asked for: approving opens it alone. null: the whole project. */
  secret_name: string | null;
  /** Written by the agent: render as plain text only. */
  reason: string;
  /** The duration the agent suggests; the owner picks the actual one when approving. */
  ttl_secs: number;
  status: string;
  created_at: number;
  /** When the request stops waiting for an answer. */
  expires_at: number;
}

export interface ServerInfo {
  address: string;
  fingerprint: string;
  listening: boolean;
  error: string | null;
  data_dir: string;
  mode: "local" | "remote" | null;
  url: string | null;
}

/** The `darkey login` command that points the CLI at this server, certificate pinned when there is one. */
export function loginCommand(info: ServerInfo): string {
  const server = info.mode === "remote" && info.url ? info.url : `https://${info.address}`;
  return `darkey login --server ${server}${info.fingerprint ? ` --fingerprint ${info.fingerprint}` : ""}`;
}

export type UnlockMethod = "password" | "recovery_phrase";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    return tMaybe(`errors.${e.code}`, { detail: e.detail }) ?? t("errors.internal", { detail: e.detail });
  }
  return t("errors.internal", { detail: String(e) });
}

type Listener = () => void;
const sessionLost = new Set<Listener>();

/** Called when an owner call fails because the session expired or the vault was locked elsewhere. */
export function onSessionLost(fn: Listener): () => void {
  sessionLost.add(fn);
  return () => sessionLost.delete(fn);
}

async function call<T>(cmd: string, args?: Record<string, unknown>, ownerCall = true): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (raw) {
    const err =
      typeof raw === "object" && raw !== null && "code" in raw
        ? new ApiError(String((raw as { code: unknown }).code), String((raw as { message?: unknown }).message ?? ""))
        : new ApiError("internal", String(raw));
    if (ownerCall && (err.code === "unauthorized" || err.code === "locked")) {
      sessionLost.forEach((fn) => fn());
    }
    throw err;
  }
}

export const api = {
  serverConfig: () => call<ServerConfig | null>("server_config", undefined, false),
  probeServer: (url: string) => call<Probe>("server_probe", { url }, false),
  connectServer: (config: ServerConfig) => call<VaultStatus>("server_connect", { config }, false),
  resetServer: () => call<null>("server_reset", undefined, false),

  status: () => call<VaultStatus>("vault_status", undefined, false),
  init: (username: string, password: string) =>
    call<{ recovery_phrase: string }>("vault_init", { username, password }, false),
  unlock: (method: UnlockMethod, secret: string) => call<void>("vault_unlock", { method, secret }, false),
  lock: () => call<void>("vault_lock", undefined, false),
  changePassword: (newPassword: string) => call<void>("vault_change_password", { newPassword }),

  projects: () => call<Project[]>("projects_list"),
  createProject: (name: string) => call<Project>("project_create", { name }),
  deleteProject: (id: string) => call<void>("project_delete", { id }),
  rotateProject: (id: string) => call<void>("project_rotate", { id }),

  secrets: (projectId: string) => call<SecretMeta[]>("secrets_list", { projectId }),
  putSecret: (projectId: string, name: string, value: string) =>
    call<void>("secret_put", { projectId, name, value }),
  revealSecret: (projectId: string, name: string) => call<string>("secret_reveal", { projectId, name }),
  /** The value goes from Rust to the clipboard; the webview never receives it. */
  copySecret: (projectId: string, name: string) => call<number>("secret_copy", { projectId, name }),
  deleteSecret: (projectId: string, name: string) => call<void>("secret_delete", { projectId, name }),
  /** Native picker; null when cancelled. */
  pickFile: () => call<PickedFile | null>("secret_pick_file", undefined, false),
  inspectFile: (path: string) => call<PickedFile>("file_inspect", { path }, false),
  /** Rust reads the file and uploads it. */
  putSecretFile: (projectId: string, name: string, path: string) =>
    call<void>("secret_put_file", { projectId, name, path }),
  /** Native save dialog, then Rust writes the file (0600). Returns the path, or null when cancelled. */
  exportSecret: (projectId: string, name: string) => call<string | null>("secret_export", { projectId, name }),
  copyText: (text: string) => call<number>("clipboard_copy", { text }, false),

  agents: () => call<AgentInfo[]>("agents_list"),
  createAgent: (name: string, projects: string[], ttlSecs: number | null, permissions: AgentPermission[]) =>
    call<CreatedAgent>("agent_create", { name, projects, ttlSecs, permissions }),
  revokeAgent: (id: string) => call<void>("agent_revoke", { id }),

  accessRequests: () => call<AccessRequest[]>("access_requests_pending"),
  /** `ttlSecs`: the duration the owner chose, 1 h to 90 days. */
  approveAccess: (id: string, ttlSecs: number) => call<ApprovedAccess>("access_request_approve", { id, ttlSecs }),
  denyAccess: (id: string) => call<void>("access_request_deny", { id }),

  audit: (limit: number, beforeId?: number) => call<AuditEntry[]>("audit_list", { limit, beforeId }),
  serverInfo: () => call<ServerInfo>("server_info", undefined, false),
};

/** Pushed by Rust every time the pending list changes, while the vault is unlocked. */
export function onAccessRequests(fn: (list: AccessRequest[]) => void): () => void {
  const off = listen<AccessRequest[]>("access-request", (e) => fn(e.payload));
  return () => {
    off.then((f) => f()).catch(() => {});
  };
}

/** Paths of files dropped on the window, and whether one is being dragged over it. */
export function onFileDrop(handlers: { over: (on: boolean) => void; drop: (paths: string[]) => void }): () => void {
  const offs = [
    listen("tauri://drag-enter", () => handlers.over(true)),
    listen("tauri://drag-leave", () => handlers.over(false)),
    listen<{ paths: string[] }>("tauri://drag-drop", (e) => {
      handlers.over(false);
      handlers.drop(e.payload.paths ?? []);
    }),
  ];
  return () => {
    offs.forEach((p) => p.then((f) => f()).catch(() => {}));
  };
}

export const MAX_FILE_SIZE = 1024 * 1024;
export const MIN_PASSWORD_LEN = 12;
export const MAX_USERNAME_LEN = 64;
export const SECRET_NAME_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;
