/**
 * Client-safe role vocabulary and the rules built on it.
 *
 * These predicates mirror the RLS policies in supabase/schema — they are not
 * the enforcement. Their job is to keep the UI from offering actions the
 * database will reject. If the two ever disagree, the database wins and the
 * user sees a failed write, which is the safe direction for them to disagree in.
 */

/**
 * Three roles, one per layer — shown as Superadmin, Admin and User; stored as
 * super_admin, subadmin and bidder, which is what every policy names:
 *
 *   super_admin  runs the platform: every account (admins and users, and
 *                which admin each user is under), reviews every team's
 *                work, changes none of it — except profiles they assign to
 *                themselves, which they work like a user
 *   subadmin     runs one team: its profiles, and which of their users works
 *                which candidate. Sees their users and their activity; adds,
 *                changes and removes none of them.
 *   bidder       works the profiles their admin assigns them — records
 *                applications and builds resumes, reads the profile itself
 *
 * An admin is also internal (on the team, counted in Trueward Finance) or a
 * guest (`app_user.admin_kind`); a user is whatever their admin is. Both, and
 * who manages finance, are set in Trueward Admin.
 *
 * `resume_builder` existed once. The database still knows the enum value
 * (Postgres cannot drop one) but a constraint refuses it, and every account
 * that held it was converted to a bidder — see 01_tables.sql.
 */
export const USER_ROLES = ["super_admin", "subadmin", "bidder"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_META: Record<
  UserRole,
  { label: string; description: string; color: string }
> = {
  super_admin: {
    label: "Superadmin",
    description:
      "Runs the platform. Manages every admin and user, reviews every team's work, and can work any profile they assign to themselves.",
    color: "purple",
  },
  subadmin: {
    label: "Admin",
    description:
      "Runs one team: their candidates, and which of their users works which profile.",
    color: "blue",
  },
  bidder: {
    label: "User",
    description:
      "Tracks applications and builds resumes for the profiles assigned to them.",
    color: "default",
  },
};

/**
 * The roles that see a whole team — or, for a super admin, every team.
 *
 * Mirrors is_admin() in supabase/schema/02_functions.sql. It answers *who may
 * read broadly*, not who may write: a super admin reviews, and only a subadmin
 * changes a team's records. That second question is managesTeam().
 */
export function isAdminRole(role: UserRole): boolean {
  return role === "subadmin" || role === "super_admin";
}

/**
 * The role that changes a team's records on anyone's behalf but their own.
 * Mirrors is_subadmin().
 */
export function managesTeam(role: UserRole): boolean {
  return role === "subadmin";
}

/**
 * Whether an account opens Trueward Finance: the superadmin, and every
 * internal admin. Mirrors finance_can_view() in trueward-finance.
 *
 * Takes the row as read with `*`: on a database that hasn't run the schema
 * with admin kinds, there is no `admin_kind`, and the old rule — the
 * superadmin and whoever has `finance_access` — is still the database's.
 */
export function opensFinance(row: {
  role: UserRole;
  finance_access?: boolean | null;
  admin_kind?: string | null;
}): boolean {
  if (row.role === "super_admin") return true;
  if (!("admin_kind" in row)) return row.finance_access === true;
  return row.role === "subadmin" && (row.admin_kind ?? "internal") === "internal";
}

export type Actor = {
  id: string;
  role: UserRole;
  createdById: string | null;
};

/** Only these two ever reach the Users page. */
export function canManageUsers(role: UserRole): boolean {
  return isAdminRole(role);
}

/**
 * Which role an actor may hand out here.
 *
 * The superadmin adds admins; that is the act of adding a team. Users are
 * added in Trueward Admin, where the admin they go under is chosen with them.
 * Admins add nobody: accounts are the superadmin's to manage.
 */
export function creatableRoles(role: UserRole): UserRole[] {
  if (role === "super_admin") return ["subadmin"];
  return [];
}

type Target = { id: string; role: UserRole; createdById: string | null };

/**
 * Whether an actor may delete a target, reset their password or edit them.
 *
 * The superadmin's alone, over every admin and user. An admin sees their
 * users but doesn't change or remove them.
 *
 * Never yourself: deleting your own account signs you out mid-session, and
 * the last super admin removing themselves would leave nobody able to appoint
 * a replacement.
 */
export function canModifyUser(actor: Actor, target: Target): boolean {
  if (actor.id === target.id) return false;
  if (actor.role === "super_admin") return target.role !== "super_admin";
  return false;
}

/**
 * Whether the actor may open the edit form for this account.
 *
 * Broader than canModifyUser, because it includes your own row: changing your
 * own name, email or password is not an escalation. Changing your own email or
 * password does ask for your current password — see updateUser.
 */
export function canEditUser(actor: Actor, target: Target): boolean {
  return actor.id === target.id || canModifyUser(actor, target);
}
