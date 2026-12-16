import { FormEvent, useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type User } from "../api";
import { ChangePassword } from "../components/ChangePassword";
import { ConfirmDialog, Empty, InlineConfirm, Notice, Pill, SkeletonRows } from "../components/ui";
import { Plus, Sliders, Spinner, Users } from "../components/icons";

export function Settings() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const users = useQuery({ queryKey: ["users"], queryFn: api.users });
  const [discordWebhook, setDiscord] = useState("");
  const [cloudflareToken, setToken] = useState("");
  const [publicIP, setIP] = useState("");
  const [acmeEmail, setEmail] = useState("");
  const [githubToken, setGithub] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("user");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [userError, setUserError] = useState("");
  const [creatingUser, setCreatingUser] = useState(false);
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState("");
  const [pwTarget, setPwTarget] = useState<User | null>(null);
  const [pwPending, setPwPending] = useState(false);
  const [pwError, setPwError] = useState("");

  useEffect(() => {
    if (!settings.data) return;
    setDiscord(settings.data.discordWebhook);
    setToken(settings.data.cloudflareToken);
    setIP(settings.data.publicIP);
    setEmail(settings.data.acmeEmail);
    setGithub(settings.data.githubToken || "");
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () =>
      api.saveSettings({ discordWebhook, cloudflareToken, publicIP, acmeEmail, githubToken }),
    onSuccess: () => {
      setError("");
      setSaved(true);
      qc.invalidateQueries({ queryKey: ["settings"] });
      window.setTimeout(() => setSaved(false), 2500);
    },
    onError: (err: Error) => setError(err.message),
  });

  const createUser = (e: FormEvent) => {
    e.preventDefault();
    setUserError("");
    setCreatingUser(true);
    api.createUser(username, password, role)
      .then(() => {
        setUsername("");
        setPassword("");
        qc.invalidateQueries({ queryKey: ["users"] });
      })
      .catch((err: Error) => setUserError(err.message))
      .finally(() => setCreatingUser(false));
  };

  const run = (id: number, action: () => Promise<unknown>) => {
    setRowError("");
    setBusyId(id);
    action()
      .then(() => qc.invalidateQueries({ queryKey: ["users"] }))
      .catch((err: Error) => setRowError(err.message))
      .finally(() => setBusyId(null));
  };

  const closePw = useCallback(() => setPwTarget(null), []);

  const changePassword = (value: string) => {
    if (!pwTarget) return;
    if (value.length < 8) {
      setPwError("Password must be at least 8 characters");
      return;
    }
    setPwError("");
    setPwPending(true);
    api.updateUser(pwTarget.id, { password: value })
      .then(() => setPwTarget(null))
      .catch((err: Error) => setPwError(err.message))
      .finally(() => setPwPending(false));
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="desc">Integrations, certificates and panel users</p>
        </div>
      </div>

      {settings.isError && <Notice kind="err">{(settings.error as Error).message}</Notice>}

      <form
        className="panel panel-pad"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setError("");
          save.mutate();
        }}
      >
        <h2 className="section-title">Integrations</h2>
        <div className="form-grid">
          <div className="field">
            <span className="label" id="lbl-discord">Discord webhook</span>
            <input className="input mono" style={{ fontSize: 12 }} value={discordWebhook} onChange={(e) => setDiscord(e.target.value)} placeholder="https://discord.com/api/webhooks/…" aria-labelledby="lbl-discord" />
            <span className="hint">Deployment and lifecycle notifications</span>
          </div>
          <div className="field">
            <span className="label" id="lbl-cf">Cloudflare token</span>
            <input className="input mono" style={{ fontSize: 12 }} value={cloudflareToken} onChange={(e) => setToken(e.target.value)} placeholder="API token" aria-labelledby="lbl-cf" />
            <span className="hint">Used to create DNS records when publishing domains</span>
          </div>
          <div className="field">
            <span className="label" id="lbl-ip">Public IP</span>
            <input className="input mono" style={{ fontSize: 12 }} value={publicIP} onChange={(e) => setIP(e.target.value)} placeholder="203.0.113.10" aria-labelledby="lbl-ip" />
            <span className="hint">Used for Cloudflare A records</span>
          </div>
          <div className="field">
            <span className="label" id="lbl-gh">GitHub token</span>
            <input className="input mono" style={{ fontSize: 12 }} type="password" value={githubToken} onChange={(e) => setGithub(e.target.value)} placeholder="github_pat_…" aria-labelledby="lbl-gh" autoComplete="off" />
            <span className="hint">Personal access token for private repository pull and clone</span>
          </div>
          <div className="field">
            <span className="label" id="lbl-acme">ACME email</span>
            <input className="input" value={acmeEmail} onChange={(e) => setEmail(e.target.value)} placeholder="certificates@example.com" aria-labelledby="lbl-acme" />
            <span className="hint">Contact address for TLS certificate issuance</span>
          </div>
        </div>
        {error && <Notice kind="err">{error}</Notice>}
        {saved && <Notice kind="ok">Settings saved.</Notice>}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
          <button className="btn btn-primary" disabled={save.isPending}>
            {save.isPending && <Spinner />}
            Save settings
          </button>
        </div>
      </form>

      <h2 className="section-title" style={{ marginTop: 26 }}>
        <span className="row" style={{ gap: 7 }}>
          <Users size={15} className="ico" />
          Users
        </span>
      </h2>

      {users.isLoading ? (
        <SkeletonRows cols={[200, 110]} rows={2} />
      ) : (users.data ?? []).length === 0 ? (
        <div className="panel">
          <Empty icon={<Sliders size={28} />} title="No users" hint="Panel users can be granted access to stacks." />
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Username</th>
                <th style={{ width: 130 }}>Role</th>
                <th style={{ width: 230, textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(users.data ?? []).map((user) => {
                const self = me.data?.id === user.id;
                return (
                  <tr key={user.id}>
                    <td>
                      {user.username}
                      {self && <span className="hint" style={{ marginLeft: 8 }}>(you)</span>}
                    </td>
                    <td>
                      {self ? (
                        <Pill tone={user.role === "admin" ? "info" : "off"}>{user.role}</Pill>
                      ) : (
                        <select
                          className="select"
                          value={user.role}
                          disabled={busyId === user.id}
                          onChange={(e) => run(user.id, () => api.updateUser(user.id, { role: e.target.value }))}
                          aria-label={`Role for ${user.username}`}
                        >
                          <option value="user">user</option>
                          <option value="admin">admin</option>
                        </select>
                      )}
                    </td>
                    <td>
                      <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                        {!self && (
                          <button className="btn btn-sm" onClick={() => { setPwError(""); setPwTarget(user); }}>
                            Password
                          </button>
                        )}
                        {!self && (
                          <InlineConfirm
                            label="Delete"
                            pending={busyId === user.id}
                            onConfirm={() => run(user.id, () => api.deleteUser(user.id))}
                          />
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rowError && <Notice kind="err">{rowError}</Notice>}
      <p className="hint" style={{ marginTop: 6 }}>
        Stacks owned by a deleted user are transferred to you.
      </p>

      <ConfirmDialog
        open={pwTarget !== null}
        title="Set a new password"
        body={pwTarget ? <>Set a new password for <strong>{pwTarget.username}</strong>. Their other sessions are signed out.</> : ""}
        confirmLabel="Update password"
        input={{ type: "password", placeholder: "New password (min. 8 characters)" }}
        pending={pwPending}
        error={pwError}
        onConfirm={changePassword}
        onCancel={closePw}
      />

      <form className="panel panel-pad" style={{ marginTop: 14 }} onSubmit={createUser}>
        <h2 className="section-title">Add user</h2>
        <div className="form-grid" style={{ alignItems: "end" }}>
          <div className="field">
            <span className="label" id="lbl-username">Username</span>
            <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="username" aria-labelledby="lbl-username" required />
          </div>
          <div className="field">
            <span className="label" id="lbl-password">Password</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" aria-labelledby="lbl-password" required />
          </div>
          <div className="field">
            <span className="label" id="lbl-role">Role</span>
            <select className="select" value={role} onChange={(e) => setRole(e.target.value)} aria-labelledby="lbl-role">
              <option value="user">user</option>
              <option value="admin">admin</option>
            </select>
          </div>
          <button className="btn" disabled={creatingUser}>
            {creatingUser ? <Spinner /> : <Plus />}
            Add user
          </button>
        </div>
        {userError && <Notice kind="err">{userError}</Notice>}
      </form>

      <ChangePassword />
    </div>
  );
}