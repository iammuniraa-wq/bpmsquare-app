import type { OnlineProduct, SystemRow, SystemSecrets } from "../contract";
import type { ApiDeps, Gate } from "./deps";

// The real Gate. Everything that needs BPMSquare goes through ../host/server, loaded on first use so the other files stay testable.

async function parts() {
  const [host, supa, sources, targets, online, tokens, mods, docs, link] = await Promise.all([
    import("../host/server"), import("../store/supabase"), import("../sources"), import("../targets"), import("../online/client"), import("../bridge/token"),
    import("../store/modules"), import("../host/documents"), import("../host/link"),
  ]);
  return { host, supa, sources, targets, online, tokens, mods, docs, link };
}

type Parts = Awaited<ReturnType<typeof parts>>;

function build(p: Parts, db: ReturnType<Parts["host"]["serviceDb"]>, tenantId: string, userId: string | null, session: { db: typeof db; tenantId: string; userId: string } | null): ApiDeps {
  const store = p.supa.supabaseStore(db, tenantId, { seal: p.host.seal, unseal: p.host.unseal });
  const modules = p.mods.supabaseModuleStore(db, tenantId, { seal: p.host.seal, unseal: p.host.unseal });
  return {
    store, userId,
    seal: p.host.seal, unseal: p.host.unseal,
    now: () => new Date(),
    ai: session ? (call) => p.host.askAi(session, call) : undefined,
    aiOn: session ? () => p.host.aiEnabled(session) : undefined,
    modules,
    readDocument: (name, bytes) => p.docs.readRequirements(name, bytes),
    readLink: session ? (url) => p.link.readLink(url) : undefined,
    staging: session
      ? {
          bucket: p.host.STAGING_BUCKET,
          prepare: (projectId, names) => p.host.stagingPrepare(session, projectId, names),
          fetch: (projectId, path) => p.host.stagingFetch(session, projectId, path),
          remove: (projectId, path) => p.host.stagingRemove(session, projectId, path),
          put: (projectId, name, bytes) => p.host.stagingPut(session, projectId, name, bytes),
        }
      : undefined,
    audit: async (n) => {
      if (session) await p.host.audit(session, n);
    },
    runner: {
      store,
      modules,
      audit: async (n) => {
        if (session) await p.host.audit(session, n);
      },
      bridgePacks: p.sources.BRIDGE_PACKS,
      onlinePacks: p.sources.ONLINE_PACKS,
      targets: p.targets.TARGETS,
      now: () => new Date(),
      client: async (system: SystemRow, o?: { retryOn429?: boolean }) => {
        const secrets: SystemSecrets = system.secrets ? (JSON.parse(p.host.unseal(system.secrets)) as SystemSecrets) : {};
        return p.online.createOnlineClient({ product: system.product as OnlineProduct, config: system.config, secrets, fetch: p.host.safeFetch, retryOn429: o?.retryOn429 });
      },
    },
  };
}

export function realGate(): Gate {
  return {
    async admin() {
      const p = await parts();
      const s = await p.host.requireMigrationAdmin();
      return build(p, s.db, s.tenantId, s.userId, s);
    },
    async bridge(token) {
      const p = await parts();
      if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return null;
      const db = p.host.serviceDb();
      const data = await p.supa.findBridgeByTokenHash(db, p.tokens.hashToken(token));
      if (!data || data.revoked_at) return null;
      const tenantId = data.tenant_id;
      if (!(await p.host.tenantHasMigration(db, tenantId))) return null;
      const deps = build(p, db, tenantId, null, null);
      const project = await deps.store.project(data.project_id);
      if (!project || project.stage === "cleared") return null;
      return { deps, projectId: project.id };
    },
    async cron(authorization) {
      const p = await parts();
      if (!p.host.cronAllowed(authorization)) return null;
      return p.host.migrationTenants(p.host.serviceDb());
    },
    async forTenant(tenantId) {
      const p = await parts();
      return build(p, p.host.serviceDb(), tenantId, null, null);
    },
  };
}
