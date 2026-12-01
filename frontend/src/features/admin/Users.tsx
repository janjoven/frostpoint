import { Eye, EyeSlash, Key, PencilSimple, Plus, Trash, Users as UsersIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { FormEvent, ReactNode, useCallback, useState } from "react";
import { Button, Empty, ErrorState, Field, Modal, Skeleton } from "../../components/ui";
import { api } from "../../lib/api";
import { ADMIN_PAGES, canAccess, LEGACY_STAFF_PAGES, type AdminPage } from "../../lib/adminAccess";
import { fmtDate, peso } from "../../lib/format";
import { useAct } from "../../lib/hooks";
import { User, ask, useAuth } from "../../store";

function PasswordInput(p: React.InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="row nowrap">
      <input {...p} className="input" name="password" type={show ? "text" : "password"} minLength={8} maxLength={128} required autoComplete="new-password" />
      <button type="button" className="btn icon" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
        {show ? <EyeSlash size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
      </button>
    </div>
  );
}

type Account = User & { is_active: boolean; created_at: string };
type Customer = Account & { orders: number; spent: number };

const StatusPill = ({ active }: { active: boolean }) => <span className={`badge ${active ? "ok" : "bad"}`}>{active ? "Active" : "Deactivated"}</span>;

/** Same receipt-style layout as the order cards: heading, one row of details, actions underneath. */
function UserCard({ user, columns, children }: { user: Account; columns: [string, ReactNode][]; children: ReactNode }) {
  return (
    <article className="admin-order-card" aria-label={user.name}>
      <header className="admin-order-card-head">
        <div><strong className="admin-user-name">{user.name}</strong><span className="muted admin-order-customer">{user.email}</span></div>
        <small className="muted">Joined {fmtDate(user.created_at)}</small>
      </header>
      <table className="admin-order-lines admin-user-lines">
        <thead><tr>{columns.map(([label]) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody><tr>{columns.map(([label, value]) => <td key={label}>{value}</td>)}</tr></tbody>
      </table>
      <footer className="admin-order-card-foot"><div className="admin-order-card-actions">{children}</div></footer>
    </article>
  );
}

export default function UsersPage() {
  const [tab, setTab] = useState<"customers" | "team">("customers");
  const me = useAuth((s) => s.user)!;
  const cust = useQuery({ queryKey: ["users", "customers"], queryFn: () => api<Customer[]>("/admin/customers") });
  const team = useQuery({ queryKey: ["users", "team"], queryFn: () => api<Account[]>("/admin/team") });
  const [adding, setAdding] = useState(false);
  const [newRole, setNewRole] = useState<User["role"]>("staff");
  const [newPages, setNewPages] = useState<AdminPage[]>([]);
  const [editPages, setEditPages] = useState<AdminPage[]>([]);
  const [accessError, setAccessError] = useState("");
  const [pwFor, setPwFor] = useState<Account | null>(null);
  const [editing, setEditing] = useState<Account | null>(null);
  const openEdit = (account: Account) => {
    setEditing(account);
    setEditPages(account.page_access ?? LEGACY_STAFF_PAGES);
    setAccessError("");
  };
  const togglePage = (pages: AdminPage[], setPages: (pages: AdminPage[]) => void, page: AdminPage) => {
    setPages(pages.includes(page) ? pages.filter((value) => value !== page) : [...pages, page]);
    setAccessError("");
  };
  const accessChoices = (pages: AdminPage[], setPages: (pages: AdminPage[]) => void) => (
    <fieldset className="admin-page-access">
      <legend>What can this person do?</legend>
      <div className="admin-page-access-grid">{ADMIN_PAGES.filter((page) => canAccess(me, page.key)).map((page) => (
        <label key={page.key}><input type="checkbox" checked={pages.includes(page.key)} onChange={() => togglePage(pages, setPages, page.key)} /> {page.label}</label>
      ))}</div>
      {accessError && <p className="field-error" role="alert">{accessError}</p>}
    </fieldset>
  );
  const closePassword = useCallback(() => setPwFor(null), []);
  const closeEdit = useCallback(() => setEditing(null), []);

  const patch = useAct(({ id, body }: { id: number; body: object }) => api(`/admin/users/${id}`, { method: "PATCH", body }), { invalidate: ["users"], success: "User updated" });
  const remove = useAct(async (u: { id: number; name: string }) => {
    const ok = await ask({ title: `Delete ${u.name}?`, body: "Accounts with orders can only be deactivated.", confirm: "Delete", danger: true });
    if (!ok) throw new Error("Cancelled");
    return api(`/admin/users/${u.id}`, { method: "DELETE" });
  }, { invalidate: ["users"], success: "User deleted" });
  const add = useAct((b: object) => api("/admin/team", { body: b }), { invalidate: ["users"], success: "Team member added" });

  const setPassword = useAct(({ id, password }: { id: number; password: string }) => api(`/admin/users/${id}/password`, { method: "PUT", body: { password } }), { invalidate: ["users"], success: "Password changed" });
  const submitPassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setPassword.mutate({ id: pwFor!.id, password }, { onSuccess: () => setPwFor(null) });
  };

  const edit = useAct(({ id, body }: { id: number; body: object }) => api<User>(`/admin/users/${id}`, { method: "PATCH", body }), { invalidate: ["users", "orders"], success: "Details saved" });
  const submitEdit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body: Record<string, unknown> = Object.fromEntries(new FormData(e.currentTarget));
    if (editing!.role === "staff") {
      if (!editPages.length) { setAccessError("Select at least one page."); return; }
      body.page_access = editPages;
    }
    edit.mutate({ id: editing!.id, body }, {
      onSuccess: (saved) => {
        if (saved.id === me.id) useAuth.setState({ user: { ...me, ...saved } });
        closeEdit();
      },
    });
  };

  /** Edit, Password, Deactivate, Delete. Owners cannot change admin accounts, and nobody deactivates or deletes themselves. */
  const actions = (u: Account) => {
    const manageable = me.role === "staff" ? u.role === "staff" || u.role === "customer" : u.role !== "admin" || me.role === "admin";
    return <>
      {manageable && <button type="button" className="btn sm" aria-label={`Edit ${u.name}`} onClick={() => openEdit(u)}><PencilSimple size={16} aria-hidden="true" /> Edit</button>}
      {manageable && <button type="button" className="btn sm" aria-label={`Change password for ${u.name}`} onClick={() => setPwFor(u)}><Key size={16} aria-hidden="true" /> Password</button>}
      {manageable && u.id !== me.id && <button type="button" className="btn sm" disabled={patch.isPending} onClick={() => patch.mutate({ id: u.id, body: { is_active: !u.is_active } })}>{u.is_active ? "Deactivate" : "Activate"}</button>}
      {manageable && u.id !== me.id && <button type="button" className="btn sm danger" disabled={remove.isPending} aria-label={`Delete ${u.name}`} onClick={() => remove.mutate(u)}><Trash size={16} aria-hidden="true" /></button>}
    </>;
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (newRole === "staff" && !newPages.length) { setAccessError("Select at least one page."); return; }
    add.mutate({ ...Object.fromEntries(new FormData(e.currentTarget)), page_access: newRole === "staff" ? newPages : null }, { onSuccess: () => setAdding(false) });
  };

  return (
    <div className="admin-detail-page admin-users-page">
      <div className="page-title">
        <h1>Users</h1>
      </div>
      <div className="admin-users-toolbar">
      <div className="seg admin-user-tabs" role="group" aria-label="User groups">
        <button type="button" aria-pressed={tab === "customers"} onClick={() => setTab("customers")}>Customers</button>
        <button type="button" aria-pressed={tab === "team"} onClick={() => setTab("team")}>Team &amp; Access</button>
      </div>
      <button type="button" className="btn primary admin-add-member" style={{ visibility: tab === "team" ? "visible" : "hidden" }} aria-hidden={tab !== "team"} tabIndex={tab === "team" ? 0 : -1} onClick={() => { setNewRole("staff"); setNewPages([]); setAccessError(""); setAdding(true); }}><Plus size={18} aria-hidden="true" /> Add team member</button>
      </div>
      <div className="card flush">
        {tab === "customers" ? (
          cust.isLoading ? <div style={{ padding: 16 }}><Skeleton h={160} /></div> : cust.isError ? <ErrorState error={cust.error} retry={() => cust.refetch()} /> : !cust.data?.length ? (
            <Empty icon={<UsersIcon size={32} aria-hidden="true" />} title="No customers yet" />
          ) : (
            <div className="admin-orders-cards">{cust.data.map((c) => (
              <UserCard key={c.id} user={c} columns={[
                ["Mobile number", <span className="num">{c.phone || "—"}</span>],
                ["Orders", <span className="num">{c.orders}</span>],
                ["Spent", <span className="num">{peso(c.spent)}</span>],
                ["Status", <StatusPill active={c.is_active} />],
              ]}>{actions(c)}</UserCard>))}</div>
          )
        ) : team.isLoading ? <div style={{ padding: 16 }}><Skeleton h={160} /></div> : team.isError ? <ErrorState error={team.error} retry={() => team.refetch()} /> : !team.data?.length ? <Empty icon={<UsersIcon size={32} aria-hidden="true" />} title="No team members yet" /> : (
          <div className="admin-orders-cards">{team.data.map((m) => (
            <UserCard key={m.id} user={m} columns={[
              ["Mobile number", <span className="num">{m.phone || "—"}</span>],
              ["Role", <label><span className="sr-only">Role for {m.name}</span>
                <select className="input" value={m.role} disabled={patch.isPending || m.id === me.id || me.role === "staff" || (m.role === "admin" && me.role !== "admin")}
                  onChange={(e) => patch.mutate({ id: m.id, body: { role: e.target.value } })}>
                  <option value="staff">Staff</option><option value="rider">Rider</option><option value="owner">Owner</option>{(me.role === "admin" || m.role === "admin") && <option value="admin">Admin</option>}
                </select></label>],
              ["Status", <StatusPill active={m.is_active} />],
              ["Page access", <span className="admin-access-summary">{m.role === "staff" ? (m.page_access ?? LEGACY_STAFF_PAGES).map((key) => ADMIN_PAGES.find((page) => page.key === key)?.label ?? key).join(", ") : m.role === "rider" ? "Rider dashboard" : m.role === "owner" ? "All except Developer Mode" : "All admin pages"}</span>],
            ]}>{actions(m)}</UserCard>))}</div>
        )}
      </div>
      {adding && (
        <Modal title="Add team member" onClose={() => setAdding(false)}>
          <form className="stack admin-edit-form" onSubmit={submit}>
            <Field label="Full name">{(p) => <input {...p} className="input" name="name" required data-autofocus />}</Field>
            <Field label="Email">{(p) => <input {...p} className="input" name="email" type="email" required />}</Field>
            <Field label="Mobile number" help="PH mobile number like 0917 123 4567. Optional.">{(p) => <input {...p} className="input" name="phone" type="tel" inputMode="tel" autoComplete="tel" />}</Field>
            <Field label="Temporary password" help="At least 8 characters. They should change it after first sign-in.">{(p) => <PasswordInput {...p} />}</Field>
            <Field label="Role">{(p) => <select {...p} className="input" name="role" value={newRole} onChange={(e) => { setNewRole(e.target.value as User["role"]); setAccessError(""); }}><option value="staff">Staff</option><option value="rider">Rider</option>{me.role !== "staff" && <option value="owner">Owner</option>}{me.role === "admin" && <option value="admin">Admin</option>}</select>}</Field>
            {newRole === "staff" && accessChoices(newPages, setNewPages)}
            <div className="admin-form-actions">
              <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
              <Button className="primary" type="submit" loading={add.isPending}>Add member</Button>
            </div>
          </form>
        </Modal>
      )}
      {editing && (
        <Modal title={`Edit ${editing.name}`} onClose={closeEdit}>
          <form className="stack admin-edit-form" onSubmit={submitEdit}>
            <Field label="Full name">{(p) => <input {...p} className="input" name="name" defaultValue={editing.name} minLength={2} maxLength={120} required data-autofocus />}</Field>
            <Field label="Mobile number" help="PH mobile number like 0917 123 4567. Leave blank if there is none.">{(p) => <input {...p} className="input" name="phone" type="tel" inputMode="tel" defaultValue={editing.phone} />}</Field>
            <Field label="Email" help="This is what they sign in with.">{(p) => <input {...p} className="input" name="email" type="email" defaultValue={editing.email} required />}</Field>
            {editing.role === "staff" && accessChoices(editPages, setEditPages)}
            <div className="admin-form-actions">
              <button type="button" className="btn" onClick={closeEdit}>Cancel</button>
              <Button className="primary" type="submit" loading={edit.isPending}>Save changes</Button>
            </div>
          </form>
        </Modal>
      )}
      {pwFor && (
        <Modal title={`Change password for ${pwFor.name}`} onClose={closePassword}>
          <form className="stack admin-edit-form" onSubmit={submitPassword}>
            <p className="muted">The current password is stored encrypted and can't be shown. Enter a new one to replace it.</p>
            <Field label="New password" help="At least 8 characters. Use the eye button to check it before saving.">{(p) => <PasswordInput {...p} data-autofocus />}</Field>
            <div className="admin-form-actions">
              <button type="button" className="btn" onClick={() => setPwFor(null)}>Cancel</button>
              <Button className="primary" type="submit" loading={setPassword.isPending}>Save password</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
