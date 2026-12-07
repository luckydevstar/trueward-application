import { createUploadthing, type FileRouter } from "uploadthing/next";
import { UploadThingError } from "uploadthing/server";

import { requireActor } from "@/lib/actor";
import { canSelfAssign, teamIdFor } from "@/lib/scope";

const f = createUploadthing();

/**
 * `middleware` runs inside the user's request, so it still has their cookies
 * and can authorize. `onUploadComplete` does not — it is a server-to-server
 * callback from UploadThing with no session attached.
 *
 * The route below hands the file's key and URL back to the browser, which then
 * writes the row. That is deliberate: an application resume can be attached to
 * a row that hasn't been inserted yet. The cost is that abandoning the page
 * between upload and save leaves a file nothing references — a small, bounded
 * leak, and the alternative (writing rows from a session-less callback) would
 * need the service-role key on the upload path.
 *
 * Profile attachments had a route here too; profiles are kept in Trueward
 * Admin now, whose documents live in Supabase Storage. The attachments
 * already uploaded stay readable there.
 */
const authorize = async () => {
  const actor = await requireActor();
  const teamId = teamIdFor(actor);

  // A super admin has no team but records applications for the profiles
  // assigned to them; the application row's policy (works_in_team) decides
  // which row the file may be attached to.
  if (canSelfAssign(actor.role)) return { teamId: null, userId: actor.id };

  // Throwing here rejects the upload before a byte is sent.
  if (!teamId) {
    throw new UploadThingError(
      "Your account isn't attached to a team, so there's nowhere to file this.",
    );
  }
  return { teamId, userId: actor.id };
};

const DOCUMENT_TYPES = {
  pdf: { maxFileSize: "8MB", maxFileCount: 1 },
  "application/msword": { maxFileSize: "8MB", maxFileCount: 1 },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    maxFileSize: "8MB",
    maxFileCount: 1,
  },
} as const;

/**
 * `awaitServerData: false` is what makes these usable.
 *
 * By default the client waits for onUploadComplete's return value before
 * resolving, which means waiting on a server-to-server callback from
 * UploadThing back into this app. Against a dev server on localhost that
 * callback cannot arrive at all, so the upload control span forever even though
 * the file had already landed.
 *
 * With it off, the upload resolves as soon as the bytes are stored, and the
 * client reads `key` and `ufsUrl` off the upload result directly — which is all
 * the caller needs. The trade is that `serverData` is null, so nothing may
 * be computed server-side and handed back; the route doesn't want that.
 */
const ROUTE_OPTIONS = { awaitServerData: false } as const;

export const uploadRouter = {
  /** The resume sent with one application, uploaded from its grid cell. */
  applicationResume: f(DOCUMENT_TYPES, ROUTE_OPTIONS)
    .middleware(authorize)
    .onUploadComplete(() => {
      // Nothing to do server-side: the browser records the file against the
      // row it belongs to, which may not exist yet when the upload starts.
    }),

} satisfies FileRouter;

export type UploadRouter = typeof uploadRouter;
