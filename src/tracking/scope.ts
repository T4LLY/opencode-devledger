import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import type { ObservationLocation, SessionInspector, SessionInfo } from "@t4lly/opencode-version-adapter";

/** Bus subscriptions are global; a binding's directory is not the event's directory. */
export class Scope {
  constructor(private readonly location: ObservationLocation, private readonly inspector: SessionInspector) {}

  async matches(directory: string, workspaceID: string | undefined): Promise<boolean> {
    if (!isAbsolute(directory) || !isAbsolute(this.location.directory) || !isAbsolute(this.location.projectDirectory) || workspaceID !== this.location.workspaceID) return false;
    try {
      const [scope, actual, root] = await Promise.all([realpath(this.location.directory), realpath(directory), realpath(this.location.projectDirectory)]);
      if (scope !== actual) return false;
      const rel = relative(root, scope);
      return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
    } catch { return false; }
  }

  async event(id: string, location: { directory: string; workspaceID?: string }): Promise<boolean> {
    // Some envelopes omit workspaceID. Do not assume that omission means the
    // session is in the default workspace: verify through the read-only inspector.
    if (location.workspaceID === undefined && this.location.workspaceID !== undefined) {
      return await this.matches(location.directory, this.location.workspaceID) && !!await this.session(id);
    }
    return this.matches(location.directory, location.workspaceID);
  }

  async session(id: string): Promise<SessionInfo | undefined> {
    const info = await this.inspector.get(id);
    return info.id === id && info.directory && await this.matches(info.directory, info.workspaceId) ? info : undefined;
  }
}
