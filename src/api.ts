import { invoke } from "@tauri-apps/api/core";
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
  created_at: number;
  updated_at: number;
}

export interface AgentInfo {
  id: string;
  name: string;
  projects: string[];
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
  copyText: (text: string) => call<number>("clipboard_copy", { text }, false),

  agents: () => call<AgentInfo[]>("agents_list"),
  createAgent: (name: string, projects: string[], ttlSecs: number | null) =>
    call<CreatedAgent>("agent_create", { name, projects, ttlSecs }),
  revokeAgent: (id: string) => call<void>("agent_revoke", { id }),

  audit: (limit: number, beforeId?: number) => call<AuditEntry[]>("audit_list", { limit, beforeId }),
  serverInfo: () => call<ServerInfo>("server_info", undefined, false),
};

export const MIN_PASSWORD_LEN = 12;
export const MAX_USERNAME_LEN = 64;
export const SECRET_NAME_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;
