import { NextResponse } from "next/server";

import { api } from "../../../../../../convex/_generated/api";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { convexRouteErrorResponse } from "@/lib/api/route-errors";
import { mintActorToken } from "@/lib/auth/actor-token";
import { getActiveSession } from "@/lib/auth/server";
import { getConvexClient } from "@/lib/convex/server-client";

/** Runs `work` for a signed-in admin, then answers with the person's remaining passkeys. */
async function respondWithPasskeys(
  request: Request,
  work: (actorToken: string) => Promise<void>,
): Promise<NextResponse> {
  const session = await getActiveSession({ allowEnrollment: false });
  if (session === null || session.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const userId = new URL(request.url).searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "Missing userId" }, { status: 400 });

  try {
    const actorToken = await mintActorToken({
      userId: session.userId,
      role: session.role,
      ...(session.sid !== undefined ? { sid: session.sid } : {}),
    });
    await work(actorToken);
    const list = await getConvexClient().query(api.passkeysInternal.listUserPasskeys, {
      actorToken,
      userId: userId as Id<"users">,
    });
    return NextResponse.json(list);
  } catch (error) {
    return convexRouteErrorResponse(
      "admin-passkeys",
      error,
      "Passkey request failed. Please try again.",
    );
  }
}

/** `?userId=`. Lists the person's working passkeys. */
export async function GET(request: Request) {
  return respondWithPasskeys(request, async () => {});
}

/** `?userId=`, body `{ credentialId }`. Revokes that passkey and signs out its sessions. */
export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => null)) as { credentialId?: unknown } | null;
  const credentialId = body?.credentialId;
  if (typeof credentialId !== "string" || credentialId.length === 0) {
    return NextResponse.json({ error: "Missing credentialId" }, { status: 400 });
  }
  return respondWithPasskeys(request, async (actorToken) => {
    await getConvexClient().mutation(api.passkeysInternal.revokeCredential, {
      actorToken,
      credentialId,
    });
  });
}
