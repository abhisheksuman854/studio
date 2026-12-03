import { useEffect, useState } from 'react';
import { RuntimeCapabilitiesCard } from './product_views';

const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error || data?.message || `HTTP ${r.status}`);
    return data;
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return null;
};

export function AdminConsole({
  user,
  onOpenSystemTool,
  onBackToWorkspace,
}: {
  user: { id: number; email: string; role: string; tenantId: number; permissions: string[] };
  onOpenSystemTool?: (toolTab: string) => void;
  onBackToWorkspace: () => void;
}) {
  const perms = new Set(user.permissions || []);
  const canDiag = perms.has('ADMIN_SYSTEM_DIAGNOSTICS');
  const canProviders = perms.has('ADMIN_PROVIDERS_VIEW');
  const canResources = perms.has('ADMIN_RESOURCE_COORDINATOR');
  const canUsers = perms.has('TENANT_MANAGE_USERS') || perms.has('ADMIN_ALL_USERS');
  const canTenants = perms.has('ADMIN_TENANTS_MANAGE');
  const canRoles = perms.has('ADMIN_SYSTEM_ADMIN_MANAGE');
  const canAudit = perms.has('ADMIN_AUDIT_LOGS');
  const canTools = perms.has('ADMIN_SYSTEM_TOOLS');

  const isAnyAdmin = canDiag || canProviders || canResources || canUsers || canTenants || canAudit || canTools;

  const defaultSection = canDiag ? 'overview' : canUsers ? 'users' : 'overview';
  const [section, setSection] = useState<'overview' | 'runtime' | 'providers' | 'resources' | 'users' | 'tools' | 'audit'>(defaultSection);

  const [overview, setOverview] = useState<any>(null);
  const [providersData, setProvidersData] = useState<any>(null);
  const [resourcesData, setResourcesData] = useState<any>(null);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [totalUsers, setTotalUsers] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [pageOffset, setPageOffset] = useState(0);
  const pageLimit = 20;
  const [selectedUserDetail, setSelectedUserDetail] = useState<any>(null);
  const [tenantsList, setTenantsList] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Create user / tenant form state
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'NORMAL_USER' | 'TENANT_ADMIN' | 'SYSTEM_ADMIN'>('NORMAL_USER');
  const [newTenantName, setNewTenantName] = useState('');

  const loadUsers = async (q = searchQuery, offset = pageOffset) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    params.set('limit', String(pageLimit));
    params.set('offset', String(offset));
    const r = await api('GET', `/admin/users?${params.toString()}`);
    setUsersList(r.users || []);
    setTotalUsers(typeof r.total === 'number' ? r.total : (r.users || []).length);
  };

  useEffect(() => {
    if (!isAnyAdmin) return;
    setErr(null);
    if (section === 'overview' && canDiag) {
      api('GET', '/admin/overview').then(setOverview).catch((e) => setErr(e.message));
    } else if (section === 'providers' && canProviders) {
      api('GET', '/admin/providers').then(setProvidersData).catch((e) => setErr(e.message));
    } else if (section === 'resources' && canResources) {
      api('GET', '/admin/resources').then(setResourcesData).catch((e) => setErr(e.message));
    } else if (section === 'users' && canUsers) {
      loadUsers(searchQuery, pageOffset).catch((e) => setErr(e.message));
      if (canTenants) {
        api('GET', '/admin/tenants').then((r) => setTenantsList(r.tenants || [])).catch(() => {});
      }
    } else if (section === 'audit' && canAudit) {
      api('GET', '/admin/audit-logs').then((r) => setAuditLogs(r.logs || [])).catch((e) => setErr(e.message));
    }
  }, [section, isAnyAdmin, pageOffset]);

  if (!isAnyAdmin) {
    return (
      <div className="card" style={{ padding: 32, border: '1px solid #ef4444', background: '#1a0b0e', textAlign: 'center' }}>
        <h2 style={{ margin: '0 0 8px', color: '#fca5a5' }}>403 — Access Denied</h2>
        <p style={{ margin: '0 0 16px', color: '#cbd5e1', fontSize: 13 }}>
          The Admin Console is restricted to authorized administrators. Your account ({user.role}) does not have administrative permissions.
        </p>
        <button type="button" className="btn btn-gold" onClick={onBackToWorkspace}>
          Return to Creative Workspace
        </button>
      </div>
    );
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api('POST', '/admin/users', {
        email: newUserEmail.trim(),
        password: newUserPassword,
        role: canRoles ? newUserRole : 'NORMAL_USER',
      });
      setNewUserEmail('');
      setNewUserPassword('');
      await loadUsers(searchQuery, 0);
      setPageOffset(0);
      setMsg('User account created.');
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleInspectUser = async (userId: number) => {
    setErr(null);
    try {
      const r = await api('GET', `/admin/users/${userId}`);
      setSelectedUserDetail(r.user || null);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleRoleChange = async (userId: number, role: string) => {
    setErr(null);
    setMsg(null);
    try {
      await api('PATCH', `/admin/users/${userId}/role`, { role });
      await loadUsers(searchQuery, pageOffset);
      if (selectedUserDetail?.id === userId) {
        await handleInspectUser(userId);
      }
      setMsg(`Updated user #${userId} role to ${role}.`);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleTenantChange = async (userId: number, tenantId: number | null) => {
    setErr(null);
    setMsg(null);
    try {
      await api('PATCH', `/admin/users/${userId}/tenant`, { tenantId });
      await loadUsers(searchQuery, pageOffset);
      if (selectedUserDetail?.id === userId) {
        await handleInspectUser(userId);
      }
      setMsg(`Updated user #${userId} tenant to ${tenantId === null ? 'default' : `#${tenantId}`}.`);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleStatusToggle = async (userId: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setErr(null);
    setMsg(null);
    try {
      await api('PATCH', `/admin/users/${userId}/status`, { status: nextStatus });
      await loadUsers(searchQuery, pageOffset);
      if (selectedUserDetail?.id === userId) {
        await handleInspectUser(userId);
      }
      setMsg(`Updated user #${userId} status to ${nextStatus}.`);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      setPageOffset(0);
      await loadUsers(searchQuery, 0);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api('POST', '/admin/tenants', { name: newTenantName.trim(), ownerUserId: user.id });
      setNewTenantName('');
      const r = await api('GET', '/admin/tenants');
      setTenantsList(r.tenants || []);
      setMsg('Tenant created.');
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card" style={{ padding: 18, border: '1px solid #334155', background: '#0b1220', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, color: '#f8fafc' }}>
            🛡️ Auravo Admin Console <span className="badge" style={{ marginLeft: 8, background: '#1e3a8a', color: '#93c5fd' }}>{user.role}</span>
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#94a3b8' }}>
            Role-restricted system diagnostics, runtime capabilities, provider health, and user/tenant administration.
          </p>
        </div>
        <button type="button" className="btn btn-outline" onClick={onBackToWorkspace}>
          ← Back to Creative Workspace
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {canDiag && (
          <>
            <button type="button" className={`btn ${section === 'overview' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('overview')}>Overview</button>
            <button type="button" className={`btn ${section === 'runtime' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('runtime')}>Runtime &amp; Capabilities</button>
          </>
        )}
        {canProviders && <button type="button" className={`btn ${section === 'providers' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('providers')}>AI Providers</button>}
        {canResources && <button type="button" className={`btn ${section === 'resources' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('resources')}>Resource Management</button>}
        {canUsers && <button type="button" className={`btn ${section === 'users' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('users')}>User Management</button>}
        {canTools && <button type="button" className={`btn ${section === 'tools' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('tools')}>System Tools &amp; Labs</button>}
        {canAudit && <button type="button" className={`btn ${section === 'audit' ? 'btn-gold' : 'btn-outline'}`} onClick={() => setSection('audit')}>Audit History</button>}
      </div>

      {err && <div style={{ padding: 10, borderRadius: 8, border: '1px solid #ef4444', color: '#fca5a5', fontSize: 12 }}>{err}</div>}
      {msg && <div style={{ padding: 10, borderRadius: 8, border: '1px solid #10b981', color: '#6ee7b7', fontSize: 12 }}>{msg}</div>}

      {section === 'overview' && canDiag && (
        <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>System Health Overview</h3>
          {overview ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, fontSize: 12 }}>
              <div style={{ padding: 10, background: '#090d16', borderRadius: 8 }}>FFmpeg: <b>{String(overview.systemHealth?.ffmpegAvailable)}</b></div>
              <div style={{ padding: 10, background: '#090d16', borderRadius: 8 }}>Python: <b>{String(overview.systemHealth?.pythonAvailable)}</b></div>
              <div style={{ padding: 10, background: '#090d16', borderRadius: 8 }}>Apple MPS: <b>{String(overview.systemHealth?.mpsAvailable)}</b></div>
              <div style={{ padding: 10, background: '#090d16', borderRadius: 8 }}>Piper TTS: <b>{String(overview.systemHealth?.piperAvailable)}</b></div>
              <div style={{ padding: 10, background: '#090d16', borderRadius: 8 }}>ComfyUI Loopback: <b>{String(overview.systemHealth?.comfyuiHealthy)}</b></div>
              <div style={{ padding: 10, background: '#090d16', borderRadius: 8 }}>Active ComfyUI Jobs: <b>{overview.activeJobs?.comfyuiActive ?? 0}</b></div>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: '#94a3b8' }}>Loading overview...</div>
          )}
        </div>
      )}

      {section === 'runtime' && canDiag && <RuntimeCapabilitiesCard />}

      {section === 'providers' && canProviders && (
        <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>AI Providers Health</h3>
          <pre style={{ margin: 0, fontSize: 11, color: '#cbd5e1', overflowX: 'auto' }}>
            {JSON.stringify(providersData, null, 2)}
          </pre>
        </div>
      )}

      {section === 'resources' && canResources && (
        <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>ResourceCoordinator &amp; Jobs</h3>
          <pre style={{ margin: 0, fontSize: 11, color: '#cbd5e1', overflowX: 'auto' }}>
            {JSON.stringify(resourcesData, null, 2)}
          </pre>
        </div>
      )}

      {section === 'users' && canUsers && (
        <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>
              {canTenants ? 'User Management (Global)' : `Tenant User Management (Tenant #${user.tenantId})`}
            </h3>
            <span className="badge" style={{ background: '#1e293b', color: '#e2e8f0' }}>
              Total Users: {totalUsers}
            </span>
          </div>

          <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="input"
              type="search"
              placeholder="Search users by email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            <button type="submit" className="btn btn-outline">Search</button>
            {searchQuery && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setSearchQuery('');
                  setPageOffset(0);
                  loadUsers('', 0).catch((e) => setErr(e.message));
                }}
              >
                Clear
              </button>
            )}
          </form>

          <form onSubmit={handleCreateUser} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input className="input" type="email" required placeholder="New user email" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
            <input className="input" type="password" required minLength={8} placeholder="Password (8+ chars)" value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} style={{ flex: 1, minWidth: 150 }} />
            {canRoles && (
              <select className="input" value={newUserRole} onChange={(e) => setNewUserRole(e.target.value as any)} style={{ width: 160 }}>
                <option value="NORMAL_USER">NORMAL_USER</option>
                <option value="TENANT_ADMIN">TENANT_ADMIN</option>
                <option value="SYSTEM_ADMIN">SYSTEM_ADMIN</option>
              </select>
            )}
            <button type="submit" className="btn btn-gold">Create User</button>
          </form>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: '#e2e8f0' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #1e293b', textAlign: 'left', color: '#94a3b8' }}>
                  <th style={{ padding: '8px 6px' }}>ID</th>
                  <th style={{ padding: '8px 6px' }}>Email</th>
                  <th style={{ padding: '8px 6px' }}>Role</th>
                  <th style={{ padding: '8px 6px' }}>Tenant</th>
                  <th style={{ padding: '8px 6px' }}>Status</th>
                  <th style={{ padding: '8px 6px' }}>Created</th>
                  <th style={{ padding: '8px 6px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {usersList.map((u) => {
                  const status = u.status || 'ACTIVE';
                  const canToggleStatus =
                    u.role !== 'ROOT_ADMIN' &&
                    u.id !== user.id &&
                    (user.role === 'ROOT_ADMIN' || (user.role === 'TENANT_ADMIN' && u.role === 'NORMAL_USER'));
                  return (
                    <tr key={u.id} style={{ borderBottom: '1px solid #1e293b' }}>
                      <td style={{ padding: '8px 6px' }}>#{u.id}</td>
                      <td style={{ padding: '8px 6px' }}>{u.email}</td>
                      <td style={{ padding: '8px 6px' }}>
                        {canRoles && u.role !== 'ROOT_ADMIN' ? (
                          <select className="input" value={u.role} onChange={(e) => handleRoleChange(u.id, e.target.value)} style={{ width: 145, fontSize: 11 }}>
                            <option value="NORMAL_USER">NORMAL_USER</option>
                            <option value="TENANT_ADMIN">TENANT_ADMIN</option>
                            <option value="SYSTEM_ADMIN">SYSTEM_ADMIN</option>
                          </select>
                        ) : (
                          <span style={{ color: '#93c5fd' }}>{u.role}</span>
                        )}
                      </td>
                      <td style={{ padding: '8px 6px' }}>
                        {canTenants && u.role !== 'ROOT_ADMIN' ? (
                          <select
                            className="input"
                            value={u.tenantId ?? ''}
                            onChange={(e) => handleTenantChange(u.id, e.target.value ? Number(e.target.value) : null)}
                            style={{ width: 130, fontSize: 11 }}
                          >
                            <option value="">Default (#{u.id})</option>
                            {tenantsList.map((t) => (
                              <option key={t.id} value={t.id}>#{t.id} {t.name}</option>
                            ))}
                          </select>
                        ) : (
                          <span>#{u.tenantId ?? u.id}</span>
                        )}
                      </td>
                      <td style={{ padding: '8px 6px' }}>
                        <span className="badge" style={{ background: status === 'SUSPENDED' ? '#7f1d1d' : '#064e3b', color: status === 'SUSPENDED' ? '#fca5a5' : '#6ee7b7' }}>
                          {status}
                        </span>
                      </td>
                      <td style={{ padding: '8px 6px', color: '#94a3b8' }}>{u.createdAt}</td>
                      <td style={{ padding: '8px 6px', display: 'flex', gap: 6 }}>
                        <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 8px' }} onClick={() => handleInspectUser(u.id)}>
                          Inspect
                        </button>
                        {canToggleStatus && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ fontSize: 11, padding: '4px 8px', borderColor: status === 'SUSPENDED' ? '#10b981' : '#ef4444', color: status === 'SUSPENDED' ? '#6ee7b7' : '#fca5a5' }}
                            onClick={() => handleStatusToggle(u.id, status)}
                          >
                            {status === 'SUSPENDED' ? 'Activate' : 'Suspend'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {usersList.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ padding: 12, textAlign: 'center', color: '#94a3b8' }}>No matching users found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#94a3b8' }}>
            <span>
              Showing {usersList.length === 0 ? 0 : pageOffset + 1}–{pageOffset + usersList.length} of {totalUsers}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-outline"
                disabled={pageOffset === 0}
                onClick={() => setPageOffset(Math.max(0, pageOffset - pageLimit))}
              >
                Prev
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={pageOffset + pageLimit >= totalUsers}
                onClick={() => setPageOffset(pageOffset + pageLimit)}
              >
                Next
              </button>
            </div>
          </div>

          {selectedUserDetail && (
            <div style={{ padding: 12, background: '#090d16', border: '1px solid #334155', borderRadius: 8, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b style={{ color: '#f8fafc' }}>User Detail: #{selectedUserDetail.id} — {selectedUserDetail.email}</b>
                <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => setSelectedUserDetail(null)}>Close</button>
              </div>
              <div style={{ color: '#cbd5e1' }}>
                Role: <b>{selectedUserDetail.role}</b> · Tenant: <b>#{selectedUserDetail.tenantId ?? selectedUserDetail.id}</b> · Status: <b>{selectedUserDetail.status || 'ACTIVE'}</b> · Created: {selectedUserDetail.createdAt}
              </div>
              {selectedUserDetail.counts && (
                <div style={{ color: '#94a3b8' }}>
                  Owned Resources — Brands: <b>{selectedUserDetail.counts.brands}</b> · Characters: <b>{selectedUserDetail.counts.characters}</b> · Projects: <b>{selectedUserDetail.counts.projects}</b>
                </div>
              )}
            </div>
          )}

          {canTenants && (
            <>
              <hr style={{ borderColor: '#1e293b' }} />
              <form onSubmit={handleCreateTenant} style={{ display: 'flex', gap: 8 }}>
                <input className="input" required placeholder="New tenant name" value={newTenantName} onChange={(e) => setNewTenantName(e.target.value)} style={{ flex: 1 }} />
                <button type="submit" className="btn btn-outline">Create Tenant</button>
              </form>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                Tenants ({tenantsList.length}): {tenantsList.map((t) => `#${t.id} ${t.name}`).join(', ') || 'None'}
              </div>
            </>
          )}
        </div>
      )}

      {section === 'tools' && canTools && onOpenSystemTool && (
        <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>System Tools &amp; Labs</h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['Generation Monitor', 'Overview', 'Experiment Gallery', 'Benchmarks', 'RAG Knowledge Store', 'Brands', 'Audience Profiles'].map((t) => (
              <button key={t} type="button" className="btn btn-outline" onClick={() => onOpenSystemTool(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
      )}

      {section === 'audit' && canAudit && (
        <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>Administrative Audit History</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11 }}>
            {auditLogs.map((l) => (
              <div key={l.id} style={{ padding: 8, background: '#090d16', borderRadius: 6, color: '#cbd5e1' }}>
                <b>{l.action}</b> by {l.actorRole} (#{l.actorUserId}) on {l.targetType}:{l.targetId} · {l.createdAt}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
