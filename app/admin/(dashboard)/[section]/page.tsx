"use client";

import { useState, type FormEvent } from "react";
import { redirect, useParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import AdminPasswordField from "@/components/admin/AdminPasswordField";
import { canSaveNewPassword } from "@/backend/src/password-policy";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { customProfileImage } from "@/lib/profile-avatar";

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
  avatar_url?: string;
  bio?: string;
  post_count?: number;
}

interface SubscriberRow {
  id: number;
  email: string;
  group_name: string;
  status: string;
}

const peopleSections = {
  users: { title: "Users", description: "View the accounts that have access to ContentFlow." },
  roles: { title: "Roles & Permissions", description: "Review the roles assigned to each account." },
  authors: { title: "Authors", description: "Browse the accounts available to your editorial team." }
};

const roles = {
  admin: { label: "Administrator", access: "Manage users, publishing, site settings, integrations and security." },
  editor: { label: "Editor", access: "Manage and publish all posts and pages. Manage media, comments, forms, menus and editorial site settings." },
  author: { label: "Author", access: "Create, edit and publish your own posts. Manage your own profile." },
  contributor: { label: "Contributor", access: "Create and edit your own drafts and submit them for review. Manage your own profile." },
  subscriber: { label: "Subscriber", access: "Access the public site and manage your own profile." }
} as const;

function roleDetails(role: string) {
  return Object.hasOwn(roles, role) ? roles[role as keyof typeof roles] : undefined;
}

type UserDeletePreview = {
  posts: number;
  pages: number;
  recipients: Pick<UserRow, "id" | "name" | "role">[];
};

function DeleteUserDialog({ user, onClose, onDeleted }: {
  user: UserRow;
  onClose: () => void;
  onDeleted: (transferred: { posts: number; pages: number }) => void;
}) {
  const endpoint = `/api/admin/users/${user.id}`;
  const preview = useAdminResource<UserDeletePreview>(endpoint + "/delete-preview");
  const [recipient, setRecipient] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const content = preview.data;
  const hasContent = Boolean(content && (content.posts || content.pages));
  const selected = content?.recipients.find((candidate) => String(candidate.id) === recipient);

  async function confirmDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content || deleting || (hasContent && !selected)) return;
    setDeleting(true);
    setError("");
    try {
      const result = await adminFetch<{ transferred: { posts: number; pages: number } }>(endpoint, {
        method: "DELETE",
        body: selected ? JSON.stringify({ transfer_to_user_id: selected.id }) : undefined
      });
      onDeleted(result.transferred);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this account.");
      preview.reload();
      setDeleting(false);
    }
  }

  return (
    <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-user-title"
      onKeyDown={(event) => { if (event.key === "Escape" && !deleting) onClose(); }}>
      <div className="cf-menu-modal" style={{ maxWidth: 540 }}>
        <header className="cf-menu-modal-header">
          <div>
            <h2 id="delete-user-title">Delete User</h2>
            <p>Delete the account for {user.name}.</p>
          </div>
          <button type="button" className="cf-button cf-button-small" onClick={onClose} disabled={deleting}>Close</button>
        </header>
        <form onSubmit={confirmDelete} className="cf-menu-modal-body cf-stack">
          {error && <AdminFeedback message={{ text: error, error: true }} />}
          <AdminResult {...preview} empty="Could not load assigned content" icon="content">
            {content && (hasContent ? (
              <>
                <p>Assigned content: <strong>{content.posts} posts</strong> and <strong>{content.pages} pages</strong>.</p>
                {content.recipients.length ? (
                  <div className="cf-field">
                    <label htmlFor="user-transfer-recipient">Transfer content to</label>
                    <select id="user-transfer-recipient" className="cf-input" value={selected ? recipient : ""}
                      onChange={(event) => setRecipient(event.target.value)} disabled={deleting} required>
                      <option value="">Choose a user</option>
                      {content.recipients.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>{candidate.name} ({roleDetails(candidate.role)?.label ?? candidate.role})</option>
                      ))}
                    </select>
                    <small className="cf-field-hint">Only active users who can manage the assigned content are listed.</small>
                  </div>
                ) : <p role="alert">No active user can receive this content.</p>}
              </>
            ) : <p>This account has no assigned posts or pages.</p>)}
          </AdminResult>
          <footer className="cf-menu-modal-footer">
            <button type="button" className="cf-button cf-button-small" onClick={onClose} disabled={deleting}>Cancel</button>
            <button type="submit" className="cf-button cf-button-danger" disabled={deleting || !content || (hasContent && !selected)}>
              {deleting ? "Deleting…" : hasContent ? "Transfer and delete" : "Delete user"}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

function PeopleSection({ section }: { section: keyof typeof peopleSections }) {
  const directory = section === "authors";
  const users = useAdminResource<{ items: UserRow[] }>(directory ? "/api/admin/author-options" : "/api/admin/users");
  const items = users.data?.items ?? [];
  const { title, description } = peopleSections[section];

  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [allowMedium, setAllowMedium] = useState(false);
  const passwordAccepted = editingId !== null && password === "" || canSaveNewPassword(password, allowMedium);
  const [role, setRole] = useState("author");
  const [status, setStatus] = useState("active");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [bio, setBio] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();
  const [deletingUser, setDeletingUser] = useState<UserRow>();

  function openNew() {
    setEditingId(null);
    setName("");
    setEmail("");
    setPassword("");
    setAllowMedium(false);
    setRole("author");
    setStatus("active");
    setAvatarUrl("");
    setBio("");
    setFormOpen(true);
    setMessage(undefined);
  }

  function openEdit(u: UserRow) {
    setEditingId(u.id);
    setName(u.name);
    setEmail(u.email);
    setPassword("");
    setAllowMedium(false);
    setRole(u.role);
    setStatus(u.status);
    setAvatarUrl(customProfileImage(u.avatar_url));
    setBio(u.bio || "");
    setFormOpen(true);
    setMessage(undefined);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!passwordAccepted) { setMessage({text:"Choose a stronger password or explicitly allow a Medium password.",error:true}); return; }
    setSaving(true);
    setMessage(undefined);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        email: email.trim(),
        role,
        status,
        avatar_url: avatarUrl.trim(),
        bio: bio.trim(),
      };
      if (password !== "") { payload.password = password; payload.allowMediumPassword = allowMedium; }

      if (editingId) {
        await adminFetch(`/api/admin/users/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        window.dispatchEvent(new Event("contentflow:profile-changed"));
        setMessage({ text: "User updated." });
      } else {
        await adminFetch("/api/admin/users", { method: "POST", body: JSON.stringify(payload) });
        setMessage({ text: "User created." });
      }
      setFormOpen(false);
      users.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save user.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title={title}
        description={description}
        actions={directory ? undefined :
          <button type="button" className="cf-button cf-button-primary" onClick={openNew}>
            <AdminOutlineIcon name="plus" size={16} /> Add User
          </button>
        }
      />
      {message && <AdminFeedback message={message} />}
      <section className="cf-panel" aria-label="Account directory" aria-busy={users.loading}>
        <AdminPanelHeader title={section === "roles" ? "Role Assignments" : "Account Directory"} icon="people" />
        <AdminResult {...users} empty="No accounts found" icon="people">
          {items.length > 0 && (
            <AdminTable
              label={title}
              searchFields={directory ? ["name"] : ["name", "email"]}
              filter={{ label: "Role", value: (user) => roleDetails(user.role)?.label ?? user.role }}
              rows={items}
              columns={[
                {
                  title: "Name",
                  layout: "wide",
                  cell: (user) => (
                    <div className="cf-person">
                      <ProfileAvatar photo={user.avatar_url} emailPhoto={`/api/admin/avatars/${user.id}`} size={31} />
                      <div>
                        <strong className="cf-cell-title">{user.name}</strong>
                        {user.bio && <span className="cf-cell-meta">{user.bio.slice(0, 60)}</span>}
                      </div>
                    </div>
                  ),
                },
                ...(directory ? [] : [{ title: "Email", layout: "wide" as const, cell: (user: UserRow) => user.email }]),
                { title: "Role", cell: (user) => <AdminStatus value={user.role} label={roleDetails(user.role)?.label} /> },
                { title: "Posts", cell: (user) => <a href={`/author/${user.id}`} target="_blank" rel="noopener noreferrer">{user.post_count ?? 0}</a> },
                ...(directory ? [] : [{ title: "Status", cell: (user: UserRow) => <AdminStatus value={user.status} /> },
                {
                  title: "Actions",
                  layout: "actions" as const,
                  cell: (user: UserRow) => (
                    <div className="cf-row-actions">
                      <button type="button" className="cf-button cf-button-small" onClick={() => openEdit(user)}>Edit</button>
                      <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => setDeletingUser(user)}>Delete</button>
                    </div>
                  ),
                }]),
              ]}
            />
          )}
        </AdminResult>
      </section>
      {!directory && (
        <section className="cf-panel" aria-label="Role access">
          <AdminPanelHeader title="Role Access" icon="security" />
          <div className="cf-panel-body cf-table-frame">
            <table className="cf-data-table">
              <thead><tr><th scope="col">Role</th><th scope="col">Access</th></tr></thead>
              <tbody>{Object.entries(roles).map(([value, entry]) => (
                <tr key={value}>
                  <th scope="row"><AdminStatus value={value} label={entry.label} /></th>
                  <td>{entry.access}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}

      {deletingUser && (
        <DeleteUserDialog user={deletingUser} onClose={() => setDeletingUser(undefined)} onDeleted={(transferred) => {
          const count = transferred.posts + transferred.pages;
          setMessage({ text: `Deleted ${deletingUser.name}.` +
            (count ? ` Transferred ${transferred.posts} posts and ${transferred.pages} pages.` : "") });
          setDeletingUser(undefined);
          users.reload();
        }} />
      )}

      {formOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label={editingId ? "Edit User" : "Add User"}>
          <div className="cf-menu-modal" style={{ maxWidth: 540 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>{editingId ? "Edit User & Role" : "Create New User"}</h2>
                <p>Assign role permissions, profile avatar, and author bio.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setFormOpen(false)}>Close</button>
            </header>
            <form onSubmit={onSubmit} className="cf-menu-modal-body cf-stack">
              <div className="cf-menu-item-form-grid">
                <div className="cf-field"><label>Full Name *</label><input className="cf-input" value={name} onChange={(e) => setName(e.target.value)} required /></div>
                <div className="cf-field"><label>Email *</label><input type="email" className="cf-input" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
                <div className="cf-field"><label htmlFor="user-new-password">{editingId ? "New Password (Optional)" : "Password *"}</label><AdminPasswordField id="user-new-password" mode="new" label={editingId ? "New password" : "Password"} value={password} onChange={setPassword} allowMedium={allowMedium} onAllowMediumChange={setAllowMedium} required={!editingId} disabled={saving} /></div>
                <div className="cf-field">
                  <label htmlFor="user-role">Role</label>
                  <select id="user-role" aria-describedby="user-role-access" className="cf-input" value={role} onChange={(e) => setRole(e.target.value)}>
                    {Object.entries(roles).map(([value, entry]) => <option key={value} value={value}>{entry.label}</option>)}
                  </select>
                  <small id="user-role-access" className="cf-field-hint">{roleDetails(role)?.access}</small>
                </div>
                <div className="cf-field">
                  <label>Status</label>
                  <select className="cf-input" value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <AdminImageUploadField id="usr-avatar" label="Profile Image" value={avatarUrl} onChange={setAvatarUrl} folder="Authors" />
              <div className="cf-field"><label>Author Bio</label><textarea className="cf-input" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} /></div>
              <footer className="cf-menu-modal-footer">
                <button type="button" className="cf-button" onClick={() => setFormOpen(false)}>Cancel</button>
                <button type="submit" className="cf-button cf-button-primary" disabled={saving || !passwordAccepted}>{saving ? "Saving…" : editingId ? "Update User" : "Create User"}</button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function SubscribersSection() {
  const subscribers = useAdminResource<{ items: SubscriberRow[] }>("/api/admin/subscribers");
  const items = subscribers.data?.items ?? [];

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="Subscribers" description="View newsletter subscriptions and their status." />
      <section className="cf-panel" aria-label="Newsletter subscribers" aria-busy={subscribers.loading}>
        <AdminPanelHeader title="Newsletter List" icon="people" />
        <AdminResult {...subscribers} empty="No subscribers yet" icon="people">
          {items.length > 0 && <AdminTable label="Subscribers" searchFields={["email"]} rows={items} columns={[
            { title: "Email", layout: "wide", cell: (subscriber) => <strong className="cf-cell-title">{subscriber.email}</strong> },
            { title: "Group", cell: (subscriber) => subscriber.group_name || "—" },
            { title: "Status", cell: (subscriber) => <AdminStatus value={subscriber.status} /> }
          ]} />}
        </AdminResult>
      </section>
    </div>
  );
}

function ProfileSection() {
  const profile = useAdminResource<{ user: Pick<UserRow, "name" | "email" | "role" | "avatar_url" | "bio"> }>("/api/auth/me");
  const user = profile.data?.user;
  const [draft, setDraft] = useState<{ name: string; bio: string }>();
  const [message, setMessage] = useState<AdminMessage>();
  const [saving, setSaving] = useState(false);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    try {
      await adminFetch("/api/auth/me", { method: "PATCH", body: JSON.stringify(draft) });
      setDraft(undefined);
      profile.reload();
      window.dispatchEvent(new Event("contentflow:profile-changed"));
      setMessage({ text: "Profile saved." });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save profile.", error: true });
    } finally { setSaving(false); }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="My Profile" description="View and manage your signed-in account."
        actions={user && !draft ? <button type="button" className="cf-button cf-button-primary" onClick={() => { setMessage(undefined); setDraft({ name: user.name, bio: user.bio || "" }); }}>Edit Profile</button> : undefined} />
      {message && <AdminFeedback message={message} />}
      <section className="cf-panel" aria-label="Account details" aria-busy={profile.loading}>
        <AdminPanelHeader title="Account Details" icon="user" />
        <AdminResult {...profile} empty="No profile available" icon="user">
          {user && <div className="cf-panel-body">
            <dl className="cf-profile-details">
              <div><dt>Name</dt><dd><span className="cf-person"><ProfileAvatar photo={user.avatar_url} emailPhoto="/api/admin/avatars/me" size={31} />{user.name}</span></dd></div>
              <div><dt>Email</dt><dd>{user.email}</dd></div>
              <div><dt>Role</dt><dd><AdminStatus value={user.role} label={roleDetails(user.role)?.label} /></dd></div>
              {user.bio && <div><dt>Bio</dt><dd>{user.bio}</dd></div>}
            </dl>
            {draft && <form className="cf-form-stack mt-3" onSubmit={saveProfile}>
              <div className="cf-field"><label htmlFor="my-profile-name">Name</label>
                <input id="my-profile-name" className="cf-input" minLength={2} maxLength={120} required disabled={saving} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div>
              <div className="cf-field"><label htmlFor="my-profile-bio">Bio</label>
                <textarea id="my-profile-bio" className="cf-input" rows={3} maxLength={1000} disabled={saving} value={draft.bio} onChange={event => setDraft({ ...draft, bio: event.target.value })} /></div>
              <div className="cf-actions">
                <button type="submit" className="cf-button cf-button-primary" disabled={saving}>Save Profile</button>
                <button type="button" className="cf-button" disabled={saving} onClick={() => setDraft(undefined)}>Cancel</button>
              </div>
            </form>}
          </div>}
        </AdminResult>
      </section>
    </div>
  );
}

export default function AdminSectionFallbackPage() {
  const { section } = useParams<{ section: string }>();
  if (section.startsWith("ai-")) redirect("/admin");
  if (section === "users" || section === "roles" || section === "authors") return <PeopleSection section={section} />;
  if (section === "newsletter") return <SubscribersSection />;
  if (section === "profile") return <ProfileSection />;

  redirect("/admin");
}
